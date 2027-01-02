# Hito 14 — Publicación controlada

## 1. Qué cambia

| Antes | Ahora |
|---|---|
| Cada unión a `main` publicaba | `main` y las PR solo **verifican** (`ci.yml`) |
| Sin typecheck ni pruebas | Obligatorias, las mismas antes de publicar |
| Versión = nº de ejecución | Versión = `package.json` = tag |
| Publicada de golpe | Borrador → se comparan los archivos subidos → visible |

**Ninguno de los workflows se ha ejecutado en GitHub.** Aquí se probaron sus reglas (`tools/test-release.js`), la sintaxis YAML y el empaquetado con verificación de artefactos.

## 2. Publicar una versión

1. En una rama: poner la versión (posterior a la última publicada, hoy 1.0.52):
   ```
   npm version 1.0.53 --no-git-tag-version
   ```
2. Unirla a `main` y esperar el CI en verde.
3. Sobre ese commit: `git tag v1.0.53` y `git push origin v1.0.53`.

## 3. Controles

- **Tag:** forma `vX.Y.Z`, igual a `package.json`, posterior a lo publicado, commit contenido en `main`, y que no exista ya publicado.
- **Verificación:** typecheck, `node tools/run-tests.js` (todas las `tools/test-*.js`), compilación y pruebas de la app real: `smoke access persistence lifecycle plan-isolation social-signup`.
- **Artefactos** (`tools/release-check.js`): instalador, blockmap y `latest.yml` coherentes (versión, nombre, tamaño, sha512); ≤ 260 MB; sin fuentes, vistas previas, claves ni bases; recursos imprescindibles presentes.

Posibles sorpresas en el primer CI: las pruebas de aislamiento necesitan AppContainer en la máquina de GitHub, y las de ventana pueden ser más lentas. Si fallan, hay que arreglarlas, no quitarlas.

`test-personal-context.js` (prueba 15) falla en local mientras `chat.ts`, `summary.ts` o `auth.ts` tengan cambios sin commit: compara con `HEAD`. En el CI no hay cambios pendientes.

## 4. Firma

Estado actual: **`NotSigned`** (comprobado).

- Con los secretos `WIN_CSC_LINK` (PFX en base64) y `WIN_CSC_KEY_PASSWORD`, electron-builder firma con sello de tiempo. La variable `REQUIRE_SIGNATURE=true` impide publicar sin firma válida. El estado queda en las notas de la versión.
- `tools/dist-signed.ps1` usa tu certificado **autofirmado**: no quita los avisos de Windows en otros equipos.
- Opciones públicas: certificado OV/EV (de pago anual; las claves nuevas suelen exigir token o firma en la nube) o Azure Trusted Signing (de pago mensual, con requisitos de elegibilidad). Comprueba precios y condiciones vigentes antes de decidir.
- Al pasar a firmar, las siguientes versiones deben firmarse siempre con el mismo editor, o el actualizador las rechazará.

## 5. Recuperación

- **Detectar:** probar la versión en un equipo antes de avisar; el actualizador muestra el error en Ajustes.
- **Retirar:** `gh release edit vX.Y.Z --prerelease` (o `--draft=true`). «Última versión» vuelve a ser la anterior y deja de ofrecerse.
- **Quien ya actualizó** no baja de versión: publicar una corrección con número mayor. Nunca reemplazar archivos de una versión publicada.
- **Reinstalar la anterior** a mano es posible, pero no hay garantía de que una base ya migrada sirva: las migraciones deben seguir siendo compatibles hacia atrás.

## 6. Configuración recomendada en GitHub (no aplicada)

- *Ruleset* de tags `v*`: solo tú puedes crearlos; prohibido moverlos o borrarlos.
- Rama `main` protegida: PR y `CI` en verde.
- Entorno `release` con aprobación manual; secretos de firma dentro de ese entorno.
- Permisos de Actions por defecto en solo lectura.
