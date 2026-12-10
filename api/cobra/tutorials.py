import re
import unicodedata
from dataclasses import dataclass
from functools import cache
from typing import NotRequired, TypedDict

CLEAR_SCORE = 7
FOUND_SCORE = 3
NEAR_SCORE = 1
MAX_FOUND = 3


class Step(TypedDict):
    title: str
    detail: str
    path: NotRequired[str]


class Link(TypedDict):
    label: str
    path: str


class Tutorial(TypedDict):
    id: str
    title: str
    category: str
    summary: str
    keys: list[str]
    steps: list[Step]
    tips: list[str]
    related: list[str]
    link: NotRequired[Link]
    minutes: int


TUTORIALS: list[Tutorial] = [
    {
        "id": "conectar-pey",
        "title": "Conectar tu cuenta Pey",
        "category": "Primeros pasos",
        "summary": (
            "Cobra genera los cobros CoDi con Pey. Lo conectas una sola vez y todo lo que "
            "cobras llega directo a tu cuenta."
        ),
        "keys": [
            "conectar pey",
            "cuenta pey",
            "pey",
            "api key",
            "llave",
            "clave de pey",
            "vincular",
            "no puedo cobrar",
            "conecta tu cuenta",
        ],
        "steps": [
            {
                "title": "Abre «Conecta tu cuenta Pey»",
                "detail": "Está arriba, en el aviso amarillo, o en tu perfil.",
                "path": "/cuenta",
            },
            {
                "title": "Pega tu llave de Pey",
                "detail": (
                    "La sacas de tu panel de Pey. Cobra la guarda cifrada y nunca la muestra "
                    "completa."
                ),
            },
            {
                "title": "Listo",
                "detail": "El aviso cambia a «CoDi activo» y ya puedes generar cobros.",
            },
        ],
        "tips": [
            "Tu equipo cobra con la cuenta del dueño: no necesitan su propia llave.",
            "Si cambias tu llave en Pey, vuelve a pegarla aquí.",
        ],
        "related": ["cobrar-qr", "abrir-negocio"],
        "link": {"label": "Conectar Pey", "path": "/cuenta"},
        "minutes": 2,
    },
    {
        "id": "cobrar-qr",
        "title": "Cobrar con QR CoDi",
        "category": "Cobrar",
        "summary": (
            "La forma más rápida en el mostrador: escribes el monto, Cobra genera un QR y "
            "tu cliente paga desde la app de su banco."
        ),
        "keys": [
            "cobrar",
            "cobro",
            "qr",
            "generar qr",
            "hacer un cobro",
            "como cobro",
            "cobrarle",
            "monto",
            "escanear",
            "mostrador",
        ],
        "steps": [
            {
                "title": "Toca «Cobrar»",
                "detail": "El botón verde del menú o del inicio.",
                "path": "/cobrar",
            },
            {
                "title": "Escribe el monto",
                "detail": (
                    "Con el teclado o los montos rápidos. Puedes agregar un concepto («2 tacos») y "
                    "una referencia."
                ),
            },
            {
                "title": "Elige cuánto dura",
                "detail": (
                    "15 min, 1 h, 24 h o sin límite. Después de ese tiempo el QR deja de servir."
                ),
            },
            {
                "title": "Genera el QR",
                "detail": (
                    "Tu cliente abre la app de su banco, elige CoDi o «Pagar con QR» y lo escanea."
                ),
            },
            {
                "title": "Espera la confirmación",
                "detail": (
                    "La pantalla (y la voz) te avisan en cuanto Pey confirma el pago. No hace "
                    "falta pedir captura."
                ),
            },
        ],
        "tips": [
            "En celular, al generar el cobro el QR se hace grande y se esconde el teclado.",
            "Si el cliente no puede escanear, usa «A su celular» o «Link de pago».",
            "Si se vence, ábrelo en Movimientos y toca «Volver a generar».",
        ],
        "related": ["cobrar-celular", "link-pago", "pantalla-caja", "verificar-pago"],
        "link": {"label": "Ir a Cobrar", "path": "/cobrar"},
        "minutes": 1,
    },
    {
        "id": "cobrar-celular",
        "title": "Cobrar a su celular (notificación CoDi)",
        "category": "Cobrar",
        "summary": (
            "Le llega una solicitud de cobro a la app del banco de tu cliente; solo la "
            "acepta. Ideal si no está frente a ti o no puede escanear."
        ),
        "keys": [
            "no esta aqui",
            "no esta presente",
            "cobrar a distancia",
            "lejos",
            "cobrar celular",
            "enviar cobrar celular",
            "a su celular",
            "notificacion",
            "solicitud de cobro",
            "mandar cobro",
            "cobrar a distancia",
            "numero de celular",
            "push",
            "pedir dinero",
        ],
        "steps": [
            {
                "title": "Abre Cobrar y escribe el monto",
                "detail": "Igual que un cobro normal.",
                "path": "/cobrar?enviar=celular",
            },
            {"title": "Toca «A su celular»", "detail": "En celular está en «Pedir a alguien»."},
            {
                "title": "Escribe su número de 10 dígitos",
                "detail": "Debe ser el celular que tiene registrado en CoDi en su banco.",
            },
            {
                "title": "Envía",
                "detail": "A tu cliente le llega la notificación; al aceptarla, tú ves «Pagado».",
            },
        ],
        "tips": [
            "Si no le llega, revisa que tenga CoDi activado en su banco o mándale un link de pago.",
            "Si eliges «Sin límite», la solicitud a su celular dura 24 horas.",
        ],
        "related": ["link-pago", "cobrar-qr", "pendientes"],
        "link": {"label": "Cobrar a su celular", "path": "/cobrar?enviar=celular"},
        "minutes": 1,
    },
    {
        "id": "link-pago",
        "title": "Mandar un link de pago por WhatsApp",
        "category": "Cobrar",
        "summary": (
            "Cobra crea un link de pago de Pey y lo abres en WhatsApp con el mensaje listo "
            "para tu cliente."
        ),
        "keys": [
            "link de pago",
            "link",
            "enlace",
            "whatsapp",
            "mandar por whats",
            "whats",
            "wats",
            "wasap",
            "por whats",
            "por whatsapp",
            "pago a distancia",
            "cobrar por whatsapp",
        ],
        "steps": [
            {
                "title": "Abre Cobrar y escribe el monto",
                "detail": "Agrega un concepto para que sepa qué paga.",
                "path": "/cobrar?enviar=link",
            },
            {
                "title": "Toca «Por WhatsApp»",
                "detail": "Opcional: escribe su número para abrir su chat directo.",
            },
            {
                "title": "Crea el link",
                "detail": "Cobra lo genera con Pey y abre WhatsApp con el mensaje.",
            },
            {"title": "Envíalo", "detail": "Cuando pague, el cobro cambia a «Pagado» solo."},
        ],
        "tips": ["Los links de pago no vencen: cancélalo en Movimientos si ya no aplica."],
        "related": ["cobrar-celular", "pendientes", "movimientos"],
        "link": {"label": "Crear link de pago", "path": "/cobrar?enviar=link"},
        "minutes": 1,
    },
    {
        "id": "pantalla-caja",
        "title": "Pantalla de caja y enseñar a pagar con voz",
        "category": "Cobrar",
        "summary": (
            "Un segundo monitor (o tablet) que ve tu cliente: muestra el QR con tu logo y, "
            "si quieres, le explica con voz cómo pagar."
        ),
        "keys": [
            "pantalla de caja",
            "pantalla del cliente",
            "segundo monitor",
            "monitor",
            "tablet",
            "ensenar a pagar",
            "tutorial de pago",
            "voz",
            "no sabe pagar",
            "cliente no sabe",
        ],
        "steps": [
            {
                "title": "Abre la pantalla del cliente",
                "detail": (
                    "Desde Inicio, «Pantalla de caja». Se abre en otra ventana: llévala al monitor "
                    "que ve tu cliente."
                ),
                "path": "/pantalla-cliente",
            },
            {
                "title": "Cobra como siempre",
                "detail": "Cada QR que generes aparece ahí con tu logo.",
            },
            {
                "title": "Enseña a pagar (opcional)",
                "detail": (
                    "Prende «Al generar, enseñarle a pagar con voz» en Cobrar y la pantalla le "
                    "explica paso a paso."
                ),
            },
        ],
        "tips": [
            "Para quien nunca ha usado CoDi, «Enséñale a pagar» tiene una guía completa.",
            "Puedes cambiar la voz con el botón de bocina de arriba.",
        ],
        "related": ["ensenale", "cobrar-qr", "voz"],
        "link": {"label": "Abrir pantalla de caja", "path": "/pantalla-cliente"},
        "minutes": 2,
    },
    {
        "id": "ensenale",
        "title": "Enseñarle a tu cliente a pagar con CoDi",
        "category": "CoDi",
        "summary": (
            "Una guía para quien nunca ha pagado con CoDi: dónde está en su banco y cómo escanear."
        ),
        "keys": [
            "cliente nunca ha usado codi",
            "nunca ha usado codi",
            "no sabe usar codi",
            "ensenale",
            "ensenar",
            "no sabe usar codi",
            "como paga el cliente",
            "banco del cliente",
            "activar codi",
            "donde encuentro codi",
        ],
        "steps": [
            {
                "title": "Abre «Enséñale a pagar»",
                "detail": "Elige el banco de tu cliente.",
                "path": "/ensenale",
            },
            {
                "title": "Sigue la guía con él",
                "detail": "Le muestra dónde está CoDi o «Pagar con QR» en su app.",
            },
            {"title": "Cobra", "detail": "Ya que lo encontró, genera el QR y que lo escanee."},
        ],
        "tips": ["Cuántos clientes aprendieron contigo aparece en tu inicio."],
        "related": ["pantalla-caja", "que-es-codi"],
        "link": {"label": "Enséñale a pagar", "path": "/ensenale"},
        "minutes": 2,
    },
    {
        "id": "verificar-pago",
        "title": "Saber si de verdad te pagaron («¿Me pagó?»)",
        "category": "Cobrar",
        "summary": (
            "Busca el pago entre lo que Pey ya confirmó. Así no te engañan con capturas de "
            "pantalla falsas."
        ),
        "keys": [
            "me pago",
            "verificar",
            "comprobante",
            "captura",
            "transferencia",
            "fraude",
            "confirmar pago",
            "si me pagaron",
            "enganan",
        ],
        "steps": [
            {"title": "Abre «¿Me pagó?»", "detail": "Desde Inicio.", "path": "/verificar"},
            {"title": "Escribe el monto", "detail": "Y, si lo tienes, la referencia del pago."},
            {
                "title": "Revisa el resultado",
                "detail": "Solo es real si Cobra lo encuentra confirmado por Pey.",
            },
        ],
        "tips": [
            "Con un cobro de Cobra no necesitas verificar: la pantalla cambia sola a «Pagado»."
        ],
        "related": ["cobrar-qr", "movimientos"],
        "link": {"label": "¿Me pagó?", "path": "/verificar"},
        "minutes": 1,
    },
    {
        "id": "movimientos",
        "title": "Revisar, cancelar o volver a generar cobros",
        "category": "Cobrar",
        "summary": (
            "En Movimientos ves todos tus cobros con su estado; desde ahí cancelas los que "
            "ya no aplican o regeneras los vencidos."
        ),
        "keys": [
            "cancelar cobrar",
            "cobrar vencido",
            "vencido",
            "borrar cobrar",
            "movimientos",
            "historial",
            "cancelar cobro",
            "regenerar",
            "vencido",
            "volver a generar",
            "ver cobros",
            "detalle del cobro",
        ],
        "steps": [
            {"title": "Abre Movimientos", "detail": "Desde el menú.", "path": "/movimientos"},
            {"title": "Filtra", "detail": "Por estado (pagado, pendiente, vencido) o por perfil."},
            {
                "title": "Abre un cobro",
                "detail": "Ves quién lo hizo, en qué caja, el pedido del catálogo y su historial.",
            },
            {
                "title": "Actúa",
                "detail": "«Cancelar» si ya no aplica o «Volver a generar» si se venció.",
            },
        ],
        "tips": ["Los pedidos del catálogo se atienden desde el detalle del cobro."],
        "related": ["pendientes", "pedidos"],
        "link": {"label": "Ir a Movimientos", "path": "/movimientos"},
        "minutes": 1,
    },
    {
        "id": "pendientes",
        "title": "Ver quién te debe",
        "category": "Cobrar",
        "summary": (
            "Los cobros que siguen sin pagarse aparecen en «Te deben» en tu inicio y en "
            "Movimientos como pendientes."
        ),
        "keys": [
            "me deben",
            "quien me debe",
            "pendientes",
            "deudores",
            "cobrar de nuevo",
            "recordar pago",
        ],
        "steps": [
            {
                "title": "Mira «Te deben» en tu inicio",
                "detail": "Cada cobro pendiente con su monto.",
                "path": "/dashboard",
            },
            {"title": "Recuérdale", "detail": "Ábrelo y reenvíalo por WhatsApp o a su celular."},
            {
                "title": "O cancélalo",
                "detail": "Si ya no aplica, cancélalo para que no se pague por error.",
            },
        ],
        "tips": ["También puedes preguntarme «¿quién me debe en mi negocio?»."],
        "related": ["movimientos", "link-pago"],
        "link": {"label": "Ver Movimientos", "path": "/movimientos"},
        "minutes": 1,
    },
    {
        "id": "abrir-negocio",
        "title": "Abrir un negocio y cambiar de perfil",
        "category": "Tu negocio",
        "summary": (
            "Cada negocio tiene su nombre, logo, catálogo, clientes y equipo. Cambias "
            "entre tu perfil personal y tus negocios en un toque."
        ),
        "keys": [
            "cambiar negocio",
            "segundo negocio",
            "crear negocio otro",
            "editar negocio",
            "logo negocio",
            "abrir negocio",
            "crear negocio",
            "nuevo negocio",
            "perfil",
            "perfiles",
            "cambiar de negocio",
            "cambiar perfil",
            "logo",
            "nombre del negocio",
        ],
        "steps": [
            {"title": "Abre Perfiles", "detail": "Desde el menú.", "path": "/perfiles"},
            {
                "title": "Toca «Abrir negocio»",
                "detail": "Ponle nombre y sube tu logo: sale en tus QR y en la pantalla de caja.",
                "path": "/negocios/nuevo",
            },
            {
                "title": "Cambia de perfil",
                "detail": (
                    "Con el selector de arriba en Cobrar o en Perfiles; lo que cobres queda en ese "
                    "negocio."
                ),
            },
        ],
        "tips": ["Puedes tener varios negocios con la misma cuenta Pey."],
        "related": ["equipo", "catalogo", "conectar-pey"],
        "link": {"label": "Ir a Perfiles", "path": "/perfiles"},
        "minutes": 2,
    },
    {
        "id": "equipo",
        "title": "Invitar a tu equipo (cajeros y administradores)",
        "category": "Tu negocio",
        "summary": (
            "Tus cajeros entran con su Google y cobran a tu cuenta Pey; tú ves quién cobró "
            "y en qué caja."
        ),
        "keys": [
            "equipo",
            "cajero",
            "cajeros",
            "empleado",
            "invitar",
            "administrador",
            "permisos",
            "caja",
            "id del negocio",
            "unirse",
        ],
        "steps": [
            {
                "title": "Abre el inicio de tu negocio",
                "detail": "Desde Perfiles, toca tu negocio.",
                "path": "/perfiles",
            },
            {
                "title": "Ve a «Tu equipo»",
                "detail": (
                    "Invita por correo de Google o comparte el ID del negocio para que pidan "
                    "unirse."
                ),
            },
            {
                "title": "Elige su papel y caja",
                "detail": "Cajero: solo cobra y ve sus cobros. Administrador: ve todo y edita.",
            },
            {
                "title": "Acepta las solicitudes",
                "detail": "Te llegan como aviso con un número en la tarjeta del equipo.",
            },
        ],
        "tips": [
            "Si alguien se va, rota el ID del negocio en «Seguridad del ID».",
            "Los cajeros no ven lo que gastan tus clientes ni editan promociones.",
        ],
        "related": ["abrir-negocio", "clientes"],
        "link": {"label": "Ir a Perfiles", "path": "/perfiles"},
        "minutes": 3,
    },
    {
        "id": "catalogo",
        "title": "Crear y publicar tu catálogo en línea",
        "category": "Vender en línea",
        "summary": (
            "Tu tienda en línea con fotos, precios y opciones. Tus clientes eligen, piden "
            "y pagan con CoDi desde el link."
        ),
        "keys": [
            "crear entrega",
            "envio a domicilio",
            "recoger en tienda",
            "subir producto",
            "crear producto",
            "compartir catalogo",
            "catalogo",
            "tienda en linea",
            "productos",
            "subir productos",
            "publicar",
            "vender en linea",
            "menu",
            "plantilla",
            "link del catalogo",
        ],
        "steps": [
            {"title": "Abre Catálogo", "detail": "Desde el menú.", "path": "/catalogo"},
            {
                "title": "Elige una plantilla",
                "detail": "Empieza con una y cámbiale colores, fuentes y bloques.",
                "path": "/catalogo/nuevo",
            },
            {
                "title": "Agrega tus productos",
                "detail": "Foto, nombre, precio y, si aplica, tallas o colores.",
            },
            {
                "title": "Configura entregas",
                "detail": (
                    "Recoger en tienda y/o envío local con costo y envío gratis desde cierto monto."
                ),
            },
            {
                "title": "Publica y comparte",
                "detail": (
                    "Copia el link o compártelo por WhatsApp; los cambios se ven hasta volver a "
                    "publicar."
                ),
            },
        ],
        "tips": [
            "Necesitas tu cuenta Pey conectada para que puedan pagar en el catálogo.",
            "Las promociones automáticas aparecen arriba de tu catálogo.",
        ],
        "related": ["pedidos", "promociones", "conectar-pey"],
        "link": {"label": "Ir a Catálogo", "path": "/catalogo"},
        "minutes": 5,
    },
    {
        "id": "pedidos",
        "title": "Atender los pedidos del catálogo",
        "category": "Vender en línea",
        "summary": (
            "Cada pedido pagado llega con los datos del cliente y la entrega. Lo avanzas y "
            "tu cliente ve el estado en su link."
        ),
        "keys": [
            "pedido",
            "pedidos",
            "atender pedido",
            "entrega",
            "preparando",
            "en camino",
            "entregado",
            "direccion",
        ],
        "steps": [
            {
                "title": "Abre Movimientos",
                "detail": "Los cobros del catálogo traen su pedido.",
                "path": "/movimientos",
            },
            {
                "title": "Abre el cobro",
                "detail": "Ves productos, cliente, celular y dirección o recolección.",
            },
            {
                "title": "Avanza el estado",
                "detail": "Preparando → En camino / Listo para recoger → Entregado.",
            },
            {"title": "Escríbele", "detail": "Con el botón de WhatsApp del pedido."},
        ],
        "tips": ["Tu cliente ve el avance en la página de su pedido sin iniciar sesión."],
        "related": ["catalogo", "movimientos"],
        "link": {"label": "Ver pedidos", "path": "/movimientos"},
        "minutes": 2,
    },
    {
        "id": "lealtad",
        "title": "Tarjeta de lealtad con sellos",
        "category": "Clientes",
        "summary": (
            "Cada pago CoDi del mismo cliente suma un sello (lo reconocemos por su cuenta, "
            "sin pedirle datos). Al llenarla gana su premio."
        ),
        "keys": [
            "lealtad",
            "sellos",
            "tarjeta",
            "tarjeta de lealtad",
            "premio",
            "clientes frecuentes",
            "puntos",
            "fidelidad",
            "recompensa",
        ],
        "steps": [
            {
                "title": "Abre Tarjeta de lealtad",
                "detail": "Desde Herramientas de tu negocio.",
                "path": "/lealtad",
            },
            {
                "title": "Diseña tu tarjeta",
                "detail": "Nombre, color, ícono, cuántos sellos y el premio final.",
            },
            {
                "title": "Agrega premios intermedios",
                "detail": "Por ejemplo un regalo al sello 3 y otro al 6.",
            },
            {
                "title": "Actívala",
                "detail": "Desde ese momento cada pago suma; tu cliente ve su tarjeta al pagar.",
            },
            {
                "title": "Entrega premios",
                "detail": "Cuando alguien completa, aparece en la lista para que lo canjees.",
            },
        ],
        "tips": ["Pon una compra mínima para que los sellos no se junten con pagos pequeños."],
        "related": ["promociones", "clientes"],
        "link": {"label": "Tarjeta de lealtad", "path": "/lealtad"},
        "minutes": 3,
    },
    {
        "id": "promociones",
        "title": "Crear promociones (descuentos, 2x1, cupones)",
        "category": "Clientes",
        "summary": (
            "Descuentos en % o $, 2x1, precio especial y envío gratis. Con CoDi el "
            "descuento ya va dentro del cobro."
        ),
        "keys": [
            "promocion",
            "promociones",
            "promo",
            "descuento",
            "2x1",
            "3x2",
            "oferta",
            "cupon",
            "codigo",
            "happy hour",
            "envio gratis",
            "precio especial",
            "rebaja",
        ],
        "steps": [
            {
                "title": "Abre Promociones",
                "detail": "Desde el menú o Herramientas de tu negocio.",
                "path": "/promociones",
            },
            {
                "title": "Toca una idea o «Nueva promoción»",
                "detail": "Happy hour, cupón para redes, 2x1, envío gratis…",
            },
            {
                "title": "Elige tipo y a qué aplica",
                "detail": "Toda la compra o productos del catálogo, con compra mínima opcional.",
            },
            {
                "title": "Elige cómo la obtienen",
                "detail": "Automática, con código (ej. AMIGOS) o premio CoDi tras pagar.",
            },
            {
                "title": "Define dónde y cuándo",
                "detail": "Catálogo y/o Cobrar, días, horario, fechas y límite de usos.",
            },
            {
                "title": "Compártela",
                "detail": (
                    "Con el botón de WhatsApp y mide lo vendido y descontado en cada tarjeta."
                ),
            },
        ],
        "tips": [
            "En Cobrar solo aplican promos de % o $ sobre toda la compra.",
            "No se acumulan de más: cada producto recibe la mejor y luego una sobre el carrito.",
        ],
        "related": ["premio-codi", "catalogo", "lealtad"],
        "link": {"label": "Ir a Promociones", "path": "/promociones"},
        "minutes": 3,
    },
    {
        "id": "premio-codi",
        "title": "Premios CoDi para que tus clientes regresen",
        "category": "Clientes",
        "summary": (
            "Después de pagar, tu cliente ve en su recibo un código personal de un solo "
            "uso para su siguiente visita."
        ),
        "keys": [
            "clientes regresen",
            "que vuelvan",
            "vuelvan",
            "regresen",
            "fidelizar",
            "premio codi",
            "que regresen",
            "regresar",
            "recuperar clientes",
            "vuelve",
            "primera compra",
            "codigo personal",
            "clientes que no vuelven",
        ],
        "steps": [
            {
                "title": "Crea una promoción",
                "detail": "Por ejemplo «Bienvenida CoDi: $50 en su 2.ª compra».",
                "path": "/promociones",
            },
            {
                "title": "En «¿Cómo la obtiene?» elige «Premio CoDi»",
                "detail": "Después de su primera compra o de cada compra, y cuántos días vale.",
            },
            {
                "title": "Tu cliente lo recibe al pagar",
                "detail": "Ve un código VUELVE-XXXXXX en su pantalla de pago.",
            },
            {
                "title": "Lo usa en su siguiente compra",
                "detail": "En el catálogo o en Cobrar con «Tiene código».",
            },
        ],
        "tips": ["En la tarjeta de la promo ves cuántos volvieron de los que lo recibieron."],
        "related": ["promociones", "clientes"],
        "link": {"label": "Crear premio", "path": "/promociones"},
        "minutes": 2,
    },
    {
        "id": "clientes",
        "title": "Conocer a tus clientes",
        "category": "Clientes",
        "summary": (
            "CoDi nos dice quién pagó (solo un identificador de su cuenta), así que sin "
            "capturar nada ves quién te compra y cada cuánto."
        ),
        "keys": [
            "clientes",
            "mis clientes",
            "quien me compra",
            "ranking",
            "frecuentes",
            "no han vuelto",
            "mejores clientes",
            "cada cuanto",
        ],
        "steps": [
            {
                "title": "Abre Clientes",
                "detail": "Desde el menú: todos tus negocios por separado.",
                "path": "/contactos",
            },
            {
                "title": "Filtra",
                "detail": "Frecuentes, nuevos, los que no han vuelto u ocasionales.",
            },
            {"title": "Actúa", "detail": "A los que no han vuelto invítalos con un premio CoDi."},
        ],
        "tips": ["Solo el dueño y los administradores ven lo que gasta cada cliente."],
        "related": ["premio-codi", "lealtad"],
        "link": {"label": "Ir a Clientes", "path": "/contactos"},
        "minutes": 1,
    },
    {
        "id": "voz",
        "title": "Avisos de voz al recibir pagos",
        "category": "Primeros pasos",
        "summary": (
            "Cobra te dice en voz alta «Recibiste $350» cuando llega un pago. Puedes "
            "apagarla o cambiar la voz."
        ),
        "keys": [
            "apagar voz",
            "desactivar voz",
            "quitar voz",
            "silenciar",
            "activar voz",
            "voz",
            "sonido",
            "aviso de voz",
            "bocina",
            "cambiar voz",
            "silenciar",
            "que hable",
        ],
        "steps": [
            {
                "title": "Toca el botón de bocina",
                "detail": "Arriba a la derecha: «Voz activada» o «Voz desactivada».",
            },
            {
                "title": "Elige la voz",
                "detail": "Con la flecha junto al botón; prueba cada una antes de elegir.",
            },
        ],
        "tips": ["En Microsoft Edge hay voces de México más naturales."],
        "related": ["pantalla-caja"],
        "minutes": 1,
    },
    {
        "id": "que-es-codi",
        "title": "¿Qué es CoDi y cuánto cuesta?",
        "category": "CoDi",
        "summary": (
            "CoDi es el sistema de cobros digitales del Banco de México: tu cliente paga "
            "desde la app de su banco y el dinero llega en segundos a tu cuenta. Banxico "
            "no permite cobrar comisiones por cada pago CoDi."
        ),
        "keys": [
            "codi",
            "que es codi",
            "banxico",
            "comision",
            "cuanto cuesta",
            "es seguro",
            "seguridad",
            "spei",
            "bancos",
        ],
        "steps": [
            {
                "title": "Tu cliente usa su banco",
                "detail": "No descarga otra app: CoDi viene en las apps de los bancos.",
            },
            {
                "title": "Paga con QR o notificación",
                "detail": "Escanea tu QR o acepta tu solicitud.",
            },
            {
                "title": "El dinero llega a tu cuenta",
                "detail": "Por SPEI, en segundos, y Cobra lo confirma.",
            },
        ],
        "tips": [
            "Cobra no guarda la cuenta de tus clientes: solo un identificador para reconocerlos.",
            "Si tu cliente no encuentra CoDi en su banco, usa «Enséñale a pagar».",
        ],
        "related": ["cobrar-qr", "ensenale"],
        "minutes": 1,
    },
]

MEANINGS = {
    "negocio": "comercio tienda local empresa changarro sucursal establecimiento marca",
    "crear": (
        "abrir agregar anadir registrar nuevo nueva generar armar montar hago hacer "
        "creo abro agrego configurar configuro alta pongo poner"
    ),
    "cobrar": "cobro cobrarle cobre cobra cobrando",
    "whatsapp": "whats wats wasap whatsap guasap wsp",
    "cajero": "empleado trabajador vendedor colaborador personal socio",
    "invitar": "agregarlo invito unir unirse",
    "producto": "articulo mercancia platillo",
    "promocion": "oferta rebaja promo descuento cupon",
    "cliente": "comprador consumidor",
    "borrar": "eliminar quitar elimino borro",
    "ver": "revisar consultar checar mirar veo reviso",
    "link": "enlace liga url",
    "celular": "telefono cel movil numero",
    "logo": "imagen foto",
    "conectar": "vincular conecto ligar",
    "debe": "deben adeudo deudor",
    "pedido": "orden",
    "sello": "punto puntos",
    "entrega": "envio domicilio",
    "enviar": "mandar mando",
    "verificar": "comprobar confirmar",
    "cambiar": "cambio cambie modificar editar edito",
    "subir": "subo cargar cargo",
    "cancelar": "cancelo cancele anular",
    "vencido": "vencio vence caduco expiro expirado",
    "apagar": "apago desactivo desactivar silencio silenciar",
    "regresen": "regresar vuelvan vuelva regrese volver",
    "pantalla": "monitor tablet tableta",
}

FILLER = (
    "puedo puede debo tengo quisiera otro otra mas el la un de en al se lo le me "
    "mi tu su es hay manera forma modo favor porfa cobra como que para con una uno "
    "los las del por mis hago hacer quiero tutorial ensename paso pasos ayuda "
    "ayudame sirve donde esta"
)

FILLER_WORDS = frozenset(FILLER.split())

SYNONYMS = {word: meaning for meaning, words in MEANINGS.items() for word in words.split()}

PHRASES = (
    (re.compile("tienda (en linea|online|virtual|digital)"), "catalogo"),
    (re.compile("pagina (de venta|web|de productos)"), "catalogo"),
    (re.compile("dar de alta"), "crear"),
    (re.compile("codigo qr"), "qr"),
    (re.compile("cuanto cobran|cuanto cuesta|cuanto me cobran|comisiones?"), "comision"),
    (re.compile("(no|nunca) (sabe|saben|ha usado|han usado)"), "nosabe"),
)


@dataclass(frozen=True)
class Subject:
    tutorial: Tutorial
    keys: list[list[str]]
    title: list[str]


def find(message: str, least: int = FOUND_SCORE) -> list[Tutorial]:
    words = _words(message)
    scored = [(_score(words, subject), subject.tutorial) for subject in _subjects()]
    found = [(score, tutorial) for score, tutorial in scored if score >= least]
    found.sort(key=lambda result: result[0], reverse=True)
    return [tutorial for _, tutorial in found[:MAX_FOUND]]


def near(message: str) -> list[Tutorial]:
    return find(message, NEAR_SCORE)


def is_clear(message: str) -> bool:
    return bool(find(message, CLEAR_SCORE))


def by_id(tutorial_id: str) -> Tutorial:
    return next(tutorial for tutorial in TUTORIALS if tutorial["id"] == tutorial_id)


def by_title(title: str) -> Tutorial | None:
    wanted = title.lower()
    return next((tutorial for tutorial in TUTORIALS if tutorial["title"].lower() == wanted), None)


def without_accents(text: str) -> str:
    return re.sub("[\u0300-\u036f]", "", unicodedata.normalize("NFD", text.lower()))


@cache
def _subjects() -> list[Subject]:
    return [
        Subject(
            tutorial,
            [words for words in map(_words, tutorial["keys"]) if words],
            [word for word in _words(tutorial["title"]) if len(word) >= 4],
        )
        for tutorial in TUTORIALS
    ]


def _words(text: str) -> list[str]:
    plain = " ".join(re.findall("[a-z0-9]+", without_accents(text)))
    for phrase, meaning in PHRASES:
        plain = phrase.sub(meaning, plain)
    meaningful = (word for word in plain.split() if len(word) > 1 and word not in FILLER_WORDS)
    return [_meaning(word) for word in meaningful]


def _meaning(word: str) -> str:
    stem = _stem(SYNONYMS.get(word, word))
    return SYNONYMS.get(stem, stem)


def _stem(word: str) -> str:
    return re.sub("(es|s)$", "", word) if len(word) > 4 else word


def _score(words: list[str], subject: Subject) -> int:
    score = 0
    counted = set()
    for key in subject.keys:
        hits = [_hit(words, part) for part in key]
        if len(key) > 1:
            if min(hits) >= 2:
                score = max(score, 3 + 2 * len(key))
        elif key[0] not in counted:
            counted.add(key[0])
            score += hits[0]
    return score + min(3, sum(word in words for word in subject.title))


def _hit(words: list[str], target: str) -> int:
    if target in words:
        return 3
    if any(_is_close(word, target) for word in words):
        return 2
    return int(any(len(word) >= 4 and target.startswith(word) for word in words))


def _is_close(word: str, target: str) -> bool:
    if abs(len(word) - len(target)) > 1 or len(word) < 5:
        return False
    start = 0
    while start < min(len(word), len(target)) and word[start] == target[start]:
        start += 1
    skip_word = start + (len(word) >= len(target))
    skip_target = start + (len(target) >= len(word))
    return word[skip_word:] == target[skip_target:]
