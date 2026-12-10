# hackathoncodiKunaytech

Hackathon codi León kunaytech

Cobra ayuda a los negocios a cobrar con CoDi y saber al momento si ya les pagaron. Los cobros se crean y se confirman con [Pey](https://pey.mx) y el dinero llega directo a la cuenta del negocio.

## Qué hace

- Cobro con QR, al celular del cliente o con link de pago
- Pantalla para el cliente que muestra el QR y avisa cuando el pago llega
- QR fijo para imprimir
- Revisión de capturas: busca el pago entre los que Pey ya confirmó
- Movimientos, varios negocios por usuario y clientes frecuentes
- Equipo con administradores y cajeros que cobran a la cuenta del dueño
- Promociones, códigos y cupones para que el cliente regrese
- Tarjetas de lealtad que se sellan solas con cada pago
- Asistente que responde preguntas sobre ventas, clientes y promociones

Pedir dinero, avisos, catálogo en línea y facturación aparecen en la app como próximas funciones.

## Arquitectura

```mermaid
flowchart LR
  U[Navegador] --> CF[CloudFront]
  CF -->|sitio| S3[S3: Angular]
  CF -->|/api/*| GW[API Gateway]
  GW --> L[10 Lambdas en Python]
  L --> DB[(DynamoDB)]
  L --> KMS[KMS]
  L --> SM[Secrets Manager]
  L --> PEY[API de Pey]
  L --> G[Google]
```

| Carpeta | Contenido                                     |
| ------- | --------------------------------------------- |
| `src`   | App en Angular                                |
| `api`   | Lambdas en Python, una por ruta de `/api`     |
| `infra` | Toda la infraestructura con AWS CDK en Python |

La llave de Pey de cada usuario se guarda cifrada con KMS y nunca regresa al navegador.

## Requisitos

- Node 24.15 o más nuevo
- Python 3.11 o más nuevo
- Un cliente OAuth de Google de tipo aplicación web
- Para desplegar, AWS CLI 2.32 o más nueva y una cuenta de AWS

## Instalar

Desde la raíz del proyecto, en PowerShell:

```powershell
python -m venv .venv
$env:Path = "$PWD\.venv\Scripts;$env:Path"
pip install -r api/requirements-dev.txt -r infra/requirements.txt
npm ci
```

La línea de `$env:Path` se repite en cada terminal nueva.

## Correr en local

1. Copia `api/.env.example` como `api/.env` y llena `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`.
2. Registra `http://localhost:4300/api/auth/google/callback` en las URI de redireccionamiento del cliente de Google.
3. Inicia la API y la app:

   ```powershell
   npm start
   ```

La app queda en http://localhost:4300 y la API en http://localhost:3200.

La API local simula los servicios de AWS en memoria, así que no necesita cuenta de AWS y los datos se borran al cerrarla. Pey no se simula: con una llave real se crean cobros reales.

## Desplegar

1. Inicia sesión en AWS y elige la región de tu cuenta, por ejemplo `us-east-2`:

   ```powershell
   aws login
   aws sts get-caller-identity
   ```

2. Compila la app:

   ```powershell
   npm run build
   ```

3. Prepara la cuenta, solo la primera vez, y despliega. El correo recibe un aviso al llegar a 5 y a 10 dólares en el mes; avisa, pero no detiene el gasto.

   ```powershell
   cd infra
   npx aws-cdk@2 bootstrap
   npx aws-cdk@2 deploy -c alertEmail=tu@correo.com
   ```

4. Al terminar, CDK muestra `Url`, `GoogleCallback` y `SecretName`:
   - Agrega `GoogleCallback` a las URI de redireccionamiento del cliente de Google.
   - En la consola de AWS abre Secrets Manager, busca `SecretName` y llena `googleClientId` y `googleClientSecret`. No cambies `sessionSecret`.

5. Abre `Url`, entra con Google y conecta tu llave de Pey.

Para publicar cambios repite los pasos 2 y 3 sin `bootstrap`, siempre con el mismo `alertEmail`.

## Borrar todo

```powershell
cd infra
npx aws-cdk@2 destroy
```

Esto elimina también la base de datos: cobros, negocios y llaves guardadas.
