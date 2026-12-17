# 🚀🧠 Quimo-Quiz Global

¡Bienvenido a **Quimo-Quiz Global**! Una aplicación de trivia moderna, interactiva y de ritmo rápido diseñada para desafiar tus conocimientos en una variedad de categorías. Construida con las últimas tecnologías web, esta aplicación ofrece una experiencia de usuario fluida y atractiva.

Pruébalo aquí: [QuimoQuiz](https://studio--studio-5703333971-e616b.us-central1.hosted.app/)

## ✨ Características Principales

- **🎨 Interfaz Moderna:** Diseño limpio y atractivo creado con **ShadCN UI** y **Tailwind CSS**, con modo claro/oscuro y controles de sonido.
- **🧠 Múltiples Categorías:** Elige entre Cultura General, Cine/TV, Ciencia, Música, Adivinanzas, Terror, Cocina o una mezcla de todas.
- **🕹️ Modos de Juego:**
  - **10 Preguntas:** Un desafío rápido de 10 preguntas.
  - **Supervivencia:** ¿Cuántas preguntas puedes responder correctamente antes de cometer 3 errores?
  - **Duelo 1 vs 1 (PvP):** Salas privadas con código para jugar en tiempo real contra otro jugador.
- **🏆 Sistema de Puntuación:** 100 puntos por acierto, más bonificaciones por tiempo restante y por racha.
- **📊 Resultados Detallados:** Resumen de la partida, revisión pregunta por pregunta y récord local por categoría y modo.
- **🔥 Base de Datos en Tiempo Real:** Preguntas y salas PvP almacenadas en **Firebase Firestore**.
- **📱 Totalmente Responsivo e Instalable:** Aplicación web progresiva (PWA) con manifest, service worker e iconos para instalar en móvil o escritorio.
- **⚔️ Modo PVP en Tiempo Real:** Crea salas privadas, comparte el código de 6 caracteres y compite ronda a ronda (5 rondas de 3 preguntas).
- **🔄 Sincronización Instantánea:** Las respuestas, puntuaciones, avance de preguntas y la revancha se reflejan al instante para todos los jugadores de la sala.

---

## 🛠️ Tecnologías Utilizadas

- **Framework:** [Next.js](https://nextjs.org/) 15 (App Router) con React 18
- **Lenguaje:** [TypeScript](https://www.typescriptlang.org/) en modo estricto
- **Estilos:** [Tailwind CSS](https://tailwindcss.com/)
- **Componentes UI:** [Shadcn/ui](https://ui.shadcn.com/)
- **Base de Datos y autenticación:** [Firebase](https://firebase.google.com/) (Firestore + autenticación anónima)
- **Iconos:** [Lucide React](https://lucide.dev/)

---

## ⚙️ Configuración y Puesta en Marcha

Sigue estos pasos para configurar y ejecutar el proyecto en tu entorno local.

### Requisitos Previos

- [Node.js](https://nodejs.org/) (versión 18 o superior)
- Una cuenta de [Firebase](https://firebase.google.com/) con Firestore y el proveedor de autenticación **Anónimo** habilitado

### 1. Clonar el Repositorio

```bash
git clone https://github.com/JoaquinCamino12/QuimoQuiz.git
cd QuimoQuiz
```

### 2. Instalar Dependencias

```bash
npm install
```

### 3. Configurar Firebase

#### a. Credenciales del cliente

La configuración del proyecto web está en `src/firebase/config.ts`. Si utilizas otro proyecto de Firebase, puedes sobrescribirla con estas variables de entorno (por ejemplo en `.env.local`):

```
NEXT_PUBLIC_FIREBASE_API_KEY=
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=
NEXT_PUBLIC_FIREBASE_PROJECT_ID=
NEXT_PUBLIC_FIREBASE_APP_ID=
```

#### b. Reglas de seguridad

El archivo `firestore.rules` contiene las reglas de Firestore:

- `PreguntasGlobales`: lectura pública, escritura solo desde el Admin SDK (el script de carga).
- `pvpGames`: solo usuarios autenticados; no se pueden listar salas (se accede conociendo el código); unirse, responder, abandonar y reiniciar por revancha están restringidos por reglas.

Para publicarlas:

```bash
npx firebase-tools deploy --only firestore:rules
```

(`firebase.json` ya apunta a `firestore.rules`.)

#### c. Clave de cuenta de servicio y carga de preguntas

1. Ve a la **Consola de Firebase** de tu proyecto.
2. Haz clic en el engranaje (⚙️) junto a "Project Overview" y selecciona **Configuración del proyecto**.
3. Ve a la pestaña **Cuentas de servicio**.
4. Haz clic en **"Generar nueva clave privada"**.
5. Renombra el archivo descargado a `service-account.json` y muévelo a la carpeta `scripts/`.

> **¡Importante!** `service-account.json` contiene claves sensibles y está incluido en `.gitignore`.

El archivo `seed.json` incluye cientos de preguntas listas para cargar.

#### Validar sin credenciales (recomendado en CI)

Puedes validar `seed.json` localmente o en CI sin necesidad de credenciales de Firebase:

```bash
npm run validate:seed
```

#### Cargar preguntas en Firestore

1. Ve a la **Consola de Firebase** de tu proyecto.
2. Haz clic en el engranaje (⚙️) junto a "Project Overview" y selecciona **Configuración del proyecto**.
3. Ve a la pestaña **Cuentas de servicio**.
4. Haz clic en **"Generar nueva clave privada"**.
5. Renombra el archivo descargado a `service-account.json` y muévelo a la carpeta `scripts/`.

> **¡Importante!** `service-account.json` contiene claves sensibles y está incluido en `.gitignore`.

Para subirlas:

```bash
npm run seed
```

El script valida el archivo completo antes de tocar la base de datos (claves, textos no vacíos, categorías, opciones duplicadas y preguntas repetidas). Usa IDs deterministas (hash del texto normalizado) y `set` con `merge`, por lo que es **idempotente**: volver a ejecutarlo no duplica preguntas y actualiza las existentes en su lugar. Por defecto solo inserta/actualiza las preguntas de `seed.json`; usa `npm run seed -- --prune` para también borrar documentos de Firestore que ya no estén en el archivo, y `npm run seed -- --dry-run` para validar sin escribir.

### 4. Ejecutar el Proyecto

```bash
npm run dev
```

La aplicación estará disponible en [http://localhost:9002](http://localhost:9002).

### Otros comandos

| Comando | Descripción |
| --- | --- |
| `npm run typecheck` | Comprueba los tipos con `tsc --noEmit`. |
| `npm run lint` | Ejecuta ESLint con la configuración de Next.js. |
| `npm run build` | Compila la aplicación para producción. |
| `npm start` | Sirve la compilación de producción. |
| `npm run seed` | Valida `seed.json` y recarga `PreguntasGlobales` (idempotente). |
| `npm run validate:seed` | Valida `seed.json` sin necesidad de credenciales de Firebase (ideal para CI). |

---

## 📝 Notas de implementación y limitaciones

- **Autenticación anónima:** cada navegador recibe un usuario anónimo de Firebase. Si se borran los datos del navegador o caduca la sesión, el historial local de récords no se conserva en el servidor.
- **PvP sin backend propio:** el anfitrión (primer jugador de la sala) es quien inicia, puntúa y avanza las preguntas mediante transacciones de Firestore, y el temporizador se calcula con el reloj del cliente a partir de una marca de tiempo compartida. Cada sala ahora puede tener una categoría seleccionada (Mix, Cultura General, Ciencia, Música, Cine/TV, Adivinanzas, Terror o Cocina); si la categoría no tiene suficientes preguntas, se cae al pool Mixto. Las reglas limitan quién puede escribir y cuándo, pero no sustituyen a un servidor autoritativo (sin Cloud Functions ni App Check).
- **Service worker:** `public/sw.js` cachea recursos estáticos y aplica *network-first* en navegaciones, con una estrategia básica de respaldo sin conexión. No se ha probado la instalación PWA en dispositivos reales.
- **Reglas de Firestore:** no se dispone de pruebas automatizadas en emulador; conviene verificarlas antes de desplegar cambios.
- **Dependencias de Genkit:** el proyecto conserva el andamiaje de Genkit y algunas dependencias de UI que no se usan en la aplicación actual.

---

## 👨‍💻 Creado por

Este proyecto fue desarrollado con ❤️ por **Joaquín Camino**.

- **Portafolio:** [joaquincamino.netlify.app](https://joaquincamino.netlify.app)
- **GitHub:** [@JoaquinCamino12](https://github.com/JoaquinCamino12)
