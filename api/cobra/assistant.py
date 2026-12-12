from collections import Counter
from dataclasses import dataclass, field
from typing import Any

from cobra import brain, conversations, intents, profiles, reports, store, tutorials
from cobra.http import HttpError
from cobra.intents import Intent, Range
from cobra.profiles import Access
from cobra.promotions import rows_of as promotions_of
from cobra.reports import money
from cobra.sessions import SessionUser
from cobra.store import Item, now_ms
from cobra.values import start_of_day

MAX_MESSAGE = 500
MAX_PENDING = 10
MAX_RELATED = 4
COMMANDS = (
    ("/comercios", "Tus negocios con lo que llevan hoy", False),
    ("/ventas", "Cuánto vendiste (hoy, semana, mes…)", True),
    ("/clientes", "Cuántos clientes te compraron", True),
    ("/reporte", "Reporte de ventas de un negocio o catálogo", True),
    ("/pendientes", "Cobros que siguen sin pagarse", True),
    ("/catalogos", "Tus catálogos y sus pedidos", True),
    ("/promos", "Promociones activas", True),
    ("/ayuda", "Qué le puedes preguntar a Cobra", False),
)
ROLES = {"owner": "Dueño", "admin": "Administrador", "cashier": "Cajero"}
WITHOUT_BUSINESS: tuple[Intent, ...] = ("ayuda", "guia", "saludo", "desconocido")
NARRATED: tuple[Intent, ...] = (
    "comercios",
    "ventas",
    "clientes",
    "pendientes",
    "promociones",
    "reporte",
)

Reply = dict[str, Any]


@dataclass(frozen=True)
class Ledger:
    user_id: str
    by_owner: dict[str, list[Item]] = field(default_factory=dict)

    def of(self, access: Access) -> list[Item]:
        if access.owner_id not in self.by_owner:
            self.by_owner[access.owner_id] = store.charges_of(access.owner_id)[::-1]
        return [
            charge
            for charge in self.by_owner[access.owner_id]
            if charge.get("business_id") == access.business_id
        ]

    def visible(self, access: Access) -> list[Item]:
        return [
            charge
            for charge in self.of(access)
            if access.is_manager or charge.get("created_by") == self.user_id
        ]


@dataclass(frozen=True)
class Question:
    user: SessionUser
    message: str
    now: int
    businesses: list[Access]
    remembered: Access | None
    business: Access | None
    ledger: Ledger

    @property
    def scope(self) -> list[Access]:
        return [self.business] if self.business else self.businesses

    @property
    def where(self) -> str:
        return _name(self.business) if self.business else "tus negocios"

    def charges(self) -> list[Item]:
        return [charge for access in self.scope for charge in self.ledger.visible(access)]


def hints(user_id: str) -> dict[str, Any]:
    businesses = [profiles.view(access) for access in profiles.all_of(user_id)]
    return {
        "commands": [
            {"command": command, "hint": hint, "needsBusiness": needs_business}
            for command, hint, needs_business in COMMANDS
        ],
        "businesses": [
            {name: business[name] for name in ("id", "name", "logoUrl")} for business in businesses
        ],
    }


def chat(user: SessionUser, body: dict[str, Any]) -> Reply:
    message = body.get("message")
    message = message.strip()[:MAX_MESSAGE] if isinstance(message, str) else ""
    if not message:
        raise HttpError(400, "Escrive tu pregunta.")
    reply = _smart_answer(user, message, body.get("businessId"))
    conversation_id = conversations.save(user.id, body.get("conversationId"), message, reply)
    return {**reply, "conversationId": conversation_id}


def _smart_answer(user: SessionUser, message: str, business_id: object) -> Reply:
    if not brain.available() or message.startswith("/") or intents.asked_title(message) is not None:
        return answer(user, message, business_id)
    businesses = profiles.all_of(user.id)
    current = next((b for b in businesses if b.business_id == business_id), None)
    decision = brain.route(
        message,
        [_name(access) for access in businesses],
        _name(current) if current else None,
        now_ms(),
    )
    if decision is None:
        return answer(user, message, business_id)
    if isinstance(decision, str):
        question = _understand(user, message, business_id)
        return _reply(decision, question.remembered, suggestions=_starters(question), ai=True)
    reply = answer(user, decision.message, business_id, decision.intent)
    if decision.intent in NARRATED and (
        reply.get("table") or reply.get("cards") or reply.get("report")
    ):
        reply["text"] = brain.narrate(message, reply) or reply["text"]
    return {**reply, "ai": True}


def answer(
    user: SessionUser, message: str, business_id: object = None, intent: Intent | None = None
) -> Reply:
    intent = intent or intents.intent_of(message)
    question = _understand(user, message, business_id)
    if not question.businesses and intent not in WITHOUT_BUSINESS:
        return _reply(
            "Todavía no tienes un negocio en Cobra. Ábrelo en Perfiles y aquí te digo cómo va.",
            links=[_link("Abrir un negocio", "/perfiles")],
        )
    match intent:
        case "comercios":
            return _businesses(question)
        case "ventas":
            return _sales(question)
        case "clientes":
            return _customers(question)
        case "pendientes":
            return _pending(question)
        case "catalogos":
            return _catalogs(question)
        case "promociones":
            return _promotions(question)
        case "reporte":
            return _report(question)
        case "guia":
            return _guide(question)
        case "tutoriales":
            return _library(question)
        case "saludo":
            return _greeting(question)
        case "ayuda":
            return _help(question)
        case _:
            return _not_understood(question)


def _understand(user: SessionUser, message: str, business_id: object) -> Question:
    businesses = profiles.all_of(user.id)
    remembered = next((b for b in businesses if b.business_id == business_id), None)
    named = intents.best_match(message, [(_name(access), access) for access in businesses])
    only = businesses[0] if len(businesses) == 1 else None
    return Question(
        user=user,
        message=message,
        now=now_ms(),
        businesses=businesses,
        remembered=remembered,
        business=named or remembered or only,
        ledger=Ledger(user.id),
    )


def _businesses(question: Question) -> Reply:
    today = Range(start_of_day(question.now), question.now, "hoy")
    cards = []
    for access in question.businesses:
        paid = reports.paid_in(reports.during(today, question.ledger.visible(access)))
        name = _name(access)
        cards.append(
            {
                "title": name,
                "subtitle": f"{ROLES[access.role]} · {_count(len(paid), 'cobro', 'cobros')} hoy",
                "value": money(reports.total_of(paid)),
                "image": profiles.view(access)["logoUrl"],
                "actions": [
                    f"Ventas de {name} esta semana",
                    f"Clientes de {name}",
                    f"Reporte de {name}",
                ],
            }
        )
    count = _count(len(cards), "negocio", "negocios")
    return _reply(f"Tienes {count}. Esto llevan hoy:", cards=cards)


def _sales(question: Question) -> Reply:
    period = intents.range_of(question.message, question.now, "hoy")
    paid = reports.paid_in(reports.during(period, question.charges()))
    business, where = question.business, question.where
    start = f"{_capital(period.label)} {where}"
    if not paid:
        suggestions = [f"Ventas de {where} este mes"]
        if business:
            suggestions.append(f"Pendientes de {where}")
        return _reply(
            f"{start} no tiene cobros pagados todavía.", business, suggestions=suggestions
        )
    if business:
        methods = reports.by_method(paid)
        columns = ["Forma de cobro", "Cobros", "Total"]
        rows = [[group["label"], str(group["count"]), group["value"]] for group in methods]
    else:
        columns = ["Negocio", "Cobros", "Total"]
        rows = [_sales_row(access, paid) for access in question.scope]
    count = _count(len(paid), "cobro pagado", "cobros pagados")
    return _reply(
        f"{start} vendió {money(reports.total_of(paid))} en {count} "
        f"(ticket promedio {money(reports.average_of(paid))}).",
        business,
        table={"columns": columns, "rows": rows},
        suggestions=[f"Reporte de {where}", f"Clientes de {where}"] if business else [],
    )


def _sales_row(access: Access, paid: list[Item]) -> list[str]:
    charges = [charge for charge in paid if charge["business_id"] == access.business_id]
    return [_name(access), str(len(charges)), money(reports.total_of(charges))]


def _customers(question: Question) -> Reply:
    period = intents.range_of(question.message, question.now, "todo")
    paid = reports.paid_in(reports.during(period, question.charges()))
    customers = reports.customers_in(paid)
    business, where = question.business, question.where
    when = "" if period.start is None else f" {period.label}"
    if not customers:
        return _reply(f"Nadie le ha comprado con CoDi a {where}{when} todavía.", business)
    returning = sum(customer.visits > 1 for customer in customers)
    bought = "compró" if len(customers) == 1 else "compraron"
    returned = "ha regresado" if returning == 1 else "han regresado"
    path = f"/negocios/{business.business_id}/clientes" if business else "/contactos"
    return _reply(
        f"{_count(len(customers), 'cliente', 'clientes')} le {bought} a {where}{when}; "
        f"{returning} {returned} más de una vez.",
        business,
        table={
            "columns": ["Cliente", "Visitas", "Gastó"],
            "rows": [
                [customer.id, str(customer.visits), money(customer.cents)]
                for customer in customers[: reports.MAX_CUSTOMERS]
            ],
        },
        links=[_link("Ver todos los clientes", path)],
        suggestions=[f"Clientes de {where} este mes"] if business else [],
    )


def _pending(question: Question) -> Reply:
    pending = reports.pending_in(question.charges(), question.now)
    where = _capital(question.where)
    if not pending:
        return _reply(f"{where} no tiene cobros pendientes. ¡Todo pagado!", question.business)
    count = _count(len(pending), "cobro pendiente", "cobros pendientes")
    return _reply(
        f"{where} tiene {count} por {money(reports.total_of(pending))}.",
        question.business,
        table={
            "columns": ["Cobro", "Forma", "Monto"],
            "rows": [_pending_row(charge) for charge in pending[:MAX_PENDING]],
        },
        links=[_link("Ver en Movimientos", "/movimientos")],
    )


def _pending_row(charge: Item) -> list[str]:
    concept = charge["concept"]
    if "phone" in charge:
        concept = f"{concept} · ••{charge['phone'][-4:]}"
    return [concept, reports.METHODS[charge["method"]], money(charge["amount_cents"])]


def _catalogs(question: Question) -> Reply:
    return _reply(
        f"{_capital(question.where)} todavía no tiene catálogos.",
        question.business,
        links=[_link("Crear un catálogo", "/catalogo")],
    )


def _promotions(question: Question) -> Reply:
    rows = []
    active = 0
    for access in question.scope:
        paid = reports.paid_in(question.ledger.of(access))
        uses = Counter(deal["id"] for charge in paid for deal in charge.get("promotions", []))
        for promotion in promotions_of(access.business_id):
            active += promotion["active"]
            state = "Activa" if promotion["active"] else "En pausa"
            rows.append([promotion["design"]["name"], state, str(uses[promotion["id"]])])
    business, where = question.business, _capital(question.where)
    path = f"/negocios/{business.business_id}/promociones" if business else "/promociones"
    if not rows:
        return _reply(
            f"{where} no tiene promociones todavía.",
            business,
            links=[_link("Crear una promoción", path)],
        )
    count = _count(len(rows), "promoción", "promociones")
    return _reply(
        f"{where} tiene {count} ({_count(active, 'activa', 'activas')}).",
        business,
        table={"columns": ["Promoción", "Estado", "Usos pagados"], "rows": rows},
        links=[_link("Ir a Promociones", path)],
    )


def _report(question: Question) -> Reply:
    access = question.business
    if not access:
        return _reply(
            "¿De qué negocio quieres el reporte?",
            suggestions=[f"Reporte de {_name(business)}" for business in question.businesses],
        )
    name = _name(access)
    period = intents.range_of(question.message, question.now, "30")
    charges = reports.during(period, question.ledger.visible(access))
    report = reports.build(name, charges, period, question.now)
    paid = reports.paid_in(charges)
    if paid:
        title = report["title"][0].lower() + report["title"][1:]
        text = (
            f"Listo, aquí está el {title} de {period.label}. "
            f"Vendió {money(reports.total_of(paid))} en {_count(len(paid), 'cobro', 'cobros')}."
        )
    else:
        text = f"En {period.label} {name} no tiene ventas pagadas; igual te dejo el reporte."
    return _reply(
        text,
        access,
        report=report,
        suggestions=[f"Reporte de {name} este mes", f"Reporte de {name} hoy"],
    )


def _guide(question: Question) -> Reply:
    title = intents.asked_title(question.message)
    exact = tutorials.by_title(title) if title else None
    found = [exact] if exact else tutorials.find(question.message)
    if not found:
        return _similar_guides(question)
    tutorial = found[0]
    related = [tutorials.by_id(tutorial_id) for tutorial_id in tutorial["related"]] + found[1:]
    titles = dict.fromkeys(other["title"] for other in related if other is not tutorial)
    return _reply(
        tutorial["summary"],
        question.remembered,
        tutorial=tutorial,
        suggestions=[f"Cómo: {title}" for title in titles][:MAX_RELATED],
    )


def _similar_guides(question: Question) -> Reply:
    near = tutorials.near(question.message)
    if not near:
        return _reply(
            "Todavía no tengo una guía para eso. Estas son todas las que tengo:",
            question.remembered,
            library=_shelves(),
        )
    return _reply(
        "No tengo una guía exacta para eso, pero quizá te sirve alguna de estas:",
        question.remembered,
        suggestions=[*(f"Cómo: {tutorial['title']}" for tutorial in near), "/tutoriales"],
    )


def _library(question: Question) -> Reply:
    return _reply(
        f"Tengo {len(tutorials.TUTORIALS)} guías paso a paso. "
        "Toca una o pregúntame «¿cómo…?» con tus palabras.",
        question.remembered,
        library=_shelves(),
    )


def _shelves() -> list[dict[str, Any]]:
    shelves: dict[str, list[dict[str, Any]]] = {}
    for tutorial in tutorials.TUTORIALS:
        shelves.setdefault(tutorial["category"], []).append(
            {"id": tutorial["id"], "title": tutorial["title"], "minutes": tutorial["minutes"]}
        )
    return [{"category": category, "items": items} for category, items in shelves.items()]


def _greeting(question: Question) -> Reply:
    name = question.user.name.partition(" ")[0] or "qué tal"
    return _reply(
        f"¡Hola, {name}! Pregúntame por tus ventas, clientes o pendientes, "
        "o escribe «/» para ver lo que sé hacer.",
        question.remembered,
        suggestions=_starters(question),
    )


def _help(question: Question) -> Reply:
    return _reply(
        "Soy tu guía en Cobra. Puedes escribir normal o usar comandos:",
        question.remembered,
        table={
            "columns": ["Escribe", "Para"],
            "rows": [
                [f"{command} negocio" if needs_business else command, hint]
                for command, hint, needs_business in COMMANDS
            ],
        },
        suggestions=[*_starters(question), "/tutoriales", "¿Cómo cobro con CoDi?"],
    )


def _not_understood(question: Question) -> Reply:
    return _reply(
        "No te entendí del todo. Puedo decirte tus ventas, clientes, pendientes, catálogos y "
        "promociones, armar un reporte o enseñarte a usar Cobra paso a paso.",
        question.remembered,
        suggestions=[*_starters(question), "/tutoriales"],
    )


def _starters(question: Question) -> list[str]:
    name = _name(question.scope[0]) if question.scope else "mi negocio"
    return [
        f"¿Cuánto vendí hoy en {name}?",
        f"¿Cuántos clientes compraron en {name}?",
        f"Genera un reporte de {name}",
        "/comercios",
    ]


def _reply(text: str, business: Access | None = None, **content: Any) -> Reply:
    subject = {"id": business.business_id, "name": _name(business)} if business else None
    return {"text": text, "business": subject, **content}


def _link(label: str, path: str) -> dict[str, str]:
    return {"label": label, "path": path}


def _name(access: Access) -> str:
    return access.business["name"]


def _count(number: int, one: str, many: str) -> str:
    return f"{number} {one if number == 1 else many}"


def _capital(text: str) -> str:
    return text[:1].upper() + text[1:]
