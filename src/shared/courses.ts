/**
 * Temario de «Aprender». Va fijo en el código (y los enlaces escritos a mano) para que ambos
 * compañeros sigan el mismo recorrido; la IA solo redacta cada lección.
 * El `id` de una lección es la clave del progreso guardado: no lo cambies.
 */
export interface Lesson {
  id: string
  title: string
  /** qué debe saber hacer quien la termina; guía lo que redacta la IA */
  goal: string
  /** documentación oficial */
  docs?: string[]
}

export interface Course {
  title: string
  /** estructura propia de sus lecciones; si falta se usa la general */
  format?: string
  lessons: Lesson[]
}

export interface Track {
  id: string
  title: string
  /** para qué sirve la ruta, en palabras del alumno */
  about: string
  /** punto de partida de los alumnos, para que la IA no explique de más ni de menos */
  level: string
  courses: Course[]
}

const AWS = 'https://docs.aws.amazon.com'
// índice de temas que inspiró los casos (CC BY-NC-SA): se enlaza como lectura, no se copian sus textos
const CASES_REF = 'https://github.com/abhishekgoyal17/one-stop-system-design-resource'

export const TRACKS: Track[] = [
  {
    id: 'uiux',
    title: 'Diseño UI/UX',
    about: 'Pantallas que se entienden: usuario, jerarquía visual, estados y accesibilidad.',
    level: 'Desarrolladores que construyen interfaces pero no tienen formación en diseño.',
    courses: [
      {
        title: 'Entender al usuario',
        lessons: [
          { id: 'ux-problema', title: 'Definir el problema antes de la pantalla', goal: 'Escribir el problema, el usuario y el resultado esperado antes de dibujar nada.' },
          { id: 'ux-flujos', title: 'Flujos de usuario', goal: 'Dibujar el recorrido de una tarea, con sus errores y atajos, y recortar pasos.' },
          { id: 'ux-pruebas', title: 'Probar con usuarios', goal: 'Hacer una prueba de usabilidad corta con pocas personas y priorizar lo encontrado.' }
        ]
      },
      {
        title: 'Diseño visual',
        lessons: [
          { id: 'ui-jerarquia', title: 'Jerarquía y espaciado', goal: 'Ordenar una pantalla con tamaño, peso, agrupación y una escala de espacios.' },
          { id: 'ui-tipografia', title: 'Tipografía y color', goal: 'Elegir una escala tipográfica y una paleta con contraste suficiente.' },
          { id: 'ui-componentes', title: 'Componentes y sistema de diseño', goal: 'Definir tokens y componentes reutilizables con todos sus estados.' }
        ]
      },
      {
        title: 'Interacción y calidad',
        lessons: [
          { id: 'ui-estados', title: 'Carga, vacío y error', goal: 'Diseñar los estados que no son el camino feliz y sus mensajes.' },
          { id: 'ui-formularios', title: 'Formularios que no frustran', goal: 'Diseñar campos, validación y mensajes de error claros.' },
          { id: 'ui-accesibilidad', title: 'Accesibilidad básica', goal: 'Revisar teclado, foco, contraste y etiquetas de una pantalla.' }
        ]
      }
    ]
  },
  {
    id: 'sistemas',
    title: 'Diseño de sistemas',
    about: 'Cómo pensar una arquitectura, escalarla y explicarla. Incluye casos reales.',
    level: 'Desarrolladores con experiencia en aplicaciones que quieren diseñar sistemas completos.',
    courses: [
      {
        title: 'Fundamentos',
        lessons: [
          { id: 'sd-requisitos', title: 'Requisitos y estimaciones', goal: 'Separar requisitos funcionales y no funcionales y estimar tráfico y datos.' },
          { id: 'sd-apis', title: 'Diseño de APIs', goal: 'Definir contratos con errores, paginación, versiones e idempotencia.' },
          { id: 'sd-datos', title: 'Modelado y elección de base de datos', goal: 'Elegir entre relacional y NoSQL según los patrones de acceso.' }
        ]
      },
      {
        title: 'Escalar y no caerse',
        lessons: [
          { id: 'sd-escalado', title: 'Escalado y balanceo', goal: 'Distinguir escalado vertical y horizontal y diseñar servicios sin estado.' },
          { id: 'sd-cache', title: 'Caché', goal: 'Decidir qué cachear, dónde y cómo invalidarlo.' },
          { id: 'sd-colas', title: 'Colas y eventos', goal: 'Usar procesamiento asíncrono con reintentos y sin duplicar efectos.' },
          { id: 'sd-fiabilidad', title: 'Disponibilidad y tolerancia a fallos', goal: 'Encontrar puntos únicos de fallo y aplicar redundancia, timeouts y reintentos.' }
        ]
      },
      {
        title: 'Decidir y comunicar',
        lessons: [
          { id: 'sd-arquitecturas', title: 'Monolito, módulos y microservicios', goal: 'Elegir el estilo de arquitectura según equipo y alcance.' },
          { id: 'sd-adr', title: 'Documentar decisiones', goal: 'Escribir un ADR y un diagrama de componentes que otro pueda entender.' },
          { id: 'sd-caso', title: 'Caso práctico completo', goal: 'Diseñar de principio a fin un sistema de notificaciones y justificar cada decisión.' }
        ]
      },
      {
        title: 'Casos reales de diseño',
        format: 'Estructura: requisitos y alcance, estimaciones con las cuentas a la vista, APIs y datos, arquitectura (diagrama ASCII en un bloque de código), la decisión difícil del caso con sus alternativas, puntos de fallo, cómo lo desplegarías en AWS y un reto final que cambie un requisito (sin la solución). Entre 800 y 1200 palabras.',
        lessons: [
          { id: 'caso-url', title: 'Acortador de URLs', goal: 'Generar claves cortas sin colisiones y soportar muchas más lecturas que escrituras.', docs: [CASES_REF] },
          { id: 'caso-limitador', title: 'Limitador de peticiones', goal: 'Comparar algoritmos de límite y aplicarlos de forma consistente en varios servidores.', docs: [CASES_REF] },
          { id: 'caso-ids', title: 'Generador de identificadores únicos', goal: 'Crear IDs únicos y ordenables en varios nodos sin coordinarse en cada petición.', docs: [CASES_REF] },
          { id: 'caso-autocompletado', title: 'Autocompletado de búsqueda', goal: 'Sugerir resultados mientras se escribe con muy baja latencia y mantenerlos al día.', docs: [CASES_REF] },
          { id: 'caso-chat', title: 'Chat en tiempo real', goal: 'Entregar mensajes en orden, mostrar presencia y recuperar lo perdido al reconectar.', docs: [CASES_REF] },
          { id: 'caso-archivos', title: 'Almacenamiento de archivos tipo Dropbox', goal: 'Subir archivos grandes por partes y sincronizarlos entre dispositivos con conflictos.', docs: [CASES_REF] },
          { id: 'caso-pagos', title: 'Sistema de pagos', goal: 'No cobrar dos veces: idempotencia, estados, webhooks y conciliación.', docs: [CASES_REF] },
          { id: 'caso-uber', title: 'Proyecto final: viajes tipo Uber', goal: 'Emparejar conductores y pasajeros por cercanía combinando lo visto en la ruta.', docs: [CASES_REF] }
        ]
      }
    ]
  },
  {
    id: 'aws',
    title: 'Desplegar en AWS',
    about: 'Pasar de conocer los servicios a publicar tu aplicación paso a paso.',
    level: 'Conocen para qué sirve cada servicio de AWS, pero nunca han montado un despliegue. No expliques qué es cada servicio: explica cómo desplegar, con comandos y en orden.',
    courses: [
      {
        title: 'Antes de desplegar',
        lessons: [
          { id: 'aws-acceso', title: 'Cuenta, permisos y CLI', goal: 'Entrar por CLI con credenciales temporales, sin usar el usuario root ni claves fijas.', docs: [`${AWS}/cli/latest/userguide/getting-started-install.html`, `${AWS}/cli/latest/userguide/cli-configure-sso.html`] },
          { id: 'aws-costes', title: 'Controlar el gasto', goal: 'Crear un presupuesto con alertas y saber qué recursos cobran aunque no se usen.', docs: [`${AWS}/cost-management/latest/userguide/budgets-managing-costs.html`] }
        ]
      },
      {
        title: 'Primeros despliegues',
        lessons: [
          { id: 'aws-web', title: 'Web estática con S3 y CloudFront', goal: 'Publicar el build de una app React con HTTPS y actualizarlo.', docs: [`${AWS}/AmazonS3/latest/userguide/WebsiteHosting.html`, `${AWS}/AmazonCloudFront/latest/DeveloperGuide/GettingStarted.html`] },
          { id: 'aws-lambda', title: 'API con Lambda y API Gateway', goal: 'Desplegar una API pequeña, ver sus logs y publicar una versión nueva.', docs: [`${AWS}/lambda/latest/dg/getting-started.html`, `${AWS}/apigateway/latest/developerguide/getting-started.html`] },
          { id: 'aws-fargate', title: 'Contenedores con ECR y ECS Fargate', goal: 'Subir una imagen Docker y dejar un servicio corriendo detrás de un balanceador.', docs: [`${AWS}/AmazonECR/latest/userguide/docker-push-ecr-image.html`, `${AWS}/AmazonECS/latest/developerguide/getting-started-fargate.html`] },
          { id: 'aws-datos', title: 'Base de datos y secretos', goal: 'Crear una base en red privada y que la aplicación lea sus credenciales de forma segura.', docs: [`${AWS}/AmazonRDS/latest/UserGuide/CHAP_GettingStarted.html`, `${AWS}/secretsmanager/latest/userguide/intro.html`] }
        ]
      },
      {
        title: 'Despliegues automáticos',
        lessons: [
          { id: 'aws-cdk', title: 'Infraestructura como código con CDK', goal: 'Describir la infraestructura en TypeScript, desplegarla, revisar cambios y borrarla.', docs: [`${AWS}/cdk/v2/guide/getting_started.html`] },
          { id: 'aws-cicd', title: 'Desplegar desde GitHub Actions', goal: 'Desplegar al hacer merge usando OIDC, sin guardar claves en GitHub.', docs: [`${AWS}/IAM/latest/UserGuide/id_roles_providers_create_oidc.html`, 'https://docs.github.com/en/actions/deployment/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services'] },
          { id: 'aws-operar', title: 'Entornos, logs y vuelta atrás', goal: 'Separar pruebas de producción, poner alarmas y revertir un despliegue que falla.', docs: [`${AWS}/AmazonCloudWatch/latest/monitoring/WhatIsCloudWatch.html`] }
        ]
      }
    ]
  }
]
