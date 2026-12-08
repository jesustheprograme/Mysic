// Publica una versión de Mysic en GitHub Releases, que es de donde se actualizan las apps instaladas.
//
//   node scripts/publicar-release.mjs escritorio [--notas "Qué cambia"]
//   node scripts/publicar-release.mjs android <ruta.apk> --codigo 4160 --nombre 0.11.3 [--notas "Qué cambia"]
//   Añade --simular para ver qué se subiría sin tocar GitHub.
//
// Escritorio: etiqueta v<versión>, marcada como «latest»; sube el instalador NSIS, su firma y latest.json (lo que lee
// el plugin updater). Android: etiqueta android-v<versionCode>, NO marcada como «latest» (si lo fuera, el escritorio
// dejaría de encontrar su latest.json); sube Mysic-android-<código>.apk y su .sha256.
// La publicación se crea como borrador y solo se hace pública cuando todo está subido: nadie recibe una versión a medias.
// Si algo falla a mitad (red cortada, error de GitHub), el borrador se borra antes de salir, así que se puede repetir
// sin más. Y al empezar se borran los borradores de la misma etiqueta que dejara una ejecución interrumpida (ventana
// cerrada a mitad). Solo se borran borradores de esa etiqueta: nunca una publicación ya pública ni la de otra versión.
// Credenciales: variable GITHUB_TOKEN (o GH_TOKEN); si no hay, las que git ya tenga guardadas para github.com.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO = 'jesustheprograme/Mysic'
const API = `https://api.github.com/repos/${REPO}`
const projectDirectory = fileURLToPath(new URL('..', import.meta.url))

const args = process.argv.slice(2)
const kind = args[0]
const option = (name) => {
  const index = args.indexOf(`--${name}`)
  return index === -1 ? undefined : args[index + 1]
}
const dryRun = args.includes('--simular')
const fail = (message) => { console.error(`ERROR: ${message}`); process.exit(1) }

function token() {
  const fromEnv = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (fromEnv) return fromEnv
  const git = spawnSync('git', ['credential', 'fill'], { encoding: 'utf8', input: 'protocol=https\nhost=github.com\n\n', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
  const password = /^password=(.+)$/m.exec(git.stdout || '')?.[1]
  if (!password) fail('No hay credenciales de GitHub. Define GITHUB_TOKEN (permiso «Contents: write» sobre el repositorio).')
  return password
}

/** Lanza (no sale): así quien llama puede limpiar el borrador antes de terminar. */
async function github(method, url, { body, headers = {}, auth }) {
  const response = await fetch(url, {
    body,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${auth}`, 'User-Agent': 'mysic-release-script', 'X-GitHub-Api-Version': '2022-11-28', ...headers },
    method,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${url.replace(/\?.*/, '')} -> ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : null
}

/** Borra la publicación [id] solo si sigue siendo un borrador de [tag]. Devuelve si la borró. */
async function deleteDraft(auth, id, tag) {
  const current = await github('GET', `${API}/releases/${id}`, { auth })
  if (!current.draft || current.tag_name !== tag) return false
  await github('DELETE', `${API}/releases/${id}`, { auth })
  return true
}

/** Borradores de [tag] que dejó una ejecución interrumpida (los borradores no aparecen en /releases/tags/<tag>). */
async function leftoverDrafts(auth, tag) {
  const releases = await github('GET', `${API}/releases?per_page=100`, { auth })
  return releases.filter((release) => release.draft && release.tag_name === tag)
}

function plan() {
  const notes = option('notas') ?? ''
  if (kind === 'escritorio') {
    const { version } = JSON.parse(readFileSync(join(projectDirectory, 'src-tauri', 'tauri.conf.json'), 'utf8'))
    const targetDirectory = process.env.CARGO_TARGET_DIR || 'C:\\mt115'
    const installerName = `Mysic_${version}_x64-setup.exe`
    const installer = join(targetDirectory, 'release', 'bundle', 'nsis', installerName)
    const signature = `${installer}.sig`
    if (!existsSync(installer)) fail(`No existe ${installer}. Compila antes con: npm run tauri:build`)
    if (!existsSync(signature)) fail(`Falta la firma ${signature}: sin ella las apps instaladas rechazan la actualización.`)
    const tag = `v${version}`
    const manifest = {
      version,
      notes,
      pub_date: new Date().toISOString(),
      platforms: {
        'windows-x86_64': {
          signature: readFileSync(signature, 'utf8').trim(),
          url: `https://github.com/${REPO}/releases/download/${tag}/${installerName}`,
        },
      },
    }
    return {
      assets: [
        { data: readFileSync(installer), name: installerName, type: 'application/vnd.microsoft.portable-executable' },
        { data: readFileSync(signature), name: `${installerName}.sig`, type: 'text/plain' },
        { data: Buffer.from(JSON.stringify(manifest, null, 2)), name: 'latest.json', type: 'application/json' },
      ],
      latest: true,
      name: `Mysic ${version}`,
      notes,
      tag,
    }
  }
  if (kind === 'android') {
    const apk = args[1]
    const code = Number(option('codigo'))
    const versionName = option('nombre')
    if (!apk || !existsSync(apk)) fail('Indica la ruta del APK universal.')
    if (!Number.isInteger(code) || code <= 0) fail('Falta --codigo <versionCode> (el número de compilación del APK).')
    if (!versionName) fail('Falta --nombre <versión visible>, por ejemplo 0.11.3.')
    const data = readFileSync(apk)
    const hash = createHash('sha256').update(data).digest('hex')
    const name = `Mysic-android-${code}.apk`
    return {
      assets: [
        { data, name, type: 'application/vnd.android.package-archive' },
        { data: Buffer.from(`${hash}  ${name}\n`), name: `${name}.sha256`, type: 'text/plain' },
      ],
      latest: false,
      name: `Mysic Android ${versionName}`,
      notes,
      tag: `android-v${code}`,
    }
  }
  return fail('Uso: publicar-release.mjs escritorio | android <ruta.apk> --codigo N --nombre X  [--notas "..."] [--simular]')
}

const release = plan()
console.log(`Publicación: ${release.name}  (etiqueta ${release.tag}, ${release.latest ? 'marcada' : 'no marcada'} como última)`)
for (const asset of release.assets) console.log(`  - ${asset.name}  ${asset.data.length} bytes  (origen: ${basename(asset.name)})`)
if (dryRun) {
  console.log('Simulación: no se ha subido nada.')
  process.exit(0)
}

const auth = token()
let draft
try {
  const existing = await fetch(`${API}/releases/tags/${release.tag}`, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${auth}`, 'User-Agent': 'mysic-release-script' } })
  if (existing.ok) fail(`Ya existe la publicación ${release.tag}. Sube la versión antes de publicar otra vez.`)

  for (const leftover of await leftoverDrafts(auth, release.tag)) {
    if (await deleteDraft(auth, leftover.id, release.tag)) {
      console.log(`  borrado el borrador a medias de una ejecución anterior (id ${leftover.id})`)
    }
  }

  draft = await github('POST', `${API}/releases`, {
    auth,
    body: JSON.stringify({ body: release.notes, draft: true, name: release.name, prerelease: false, tag_name: release.tag }),
  })
  for (const asset of release.assets) {
    const uploadUrl = `${draft.upload_url.replace(/\{.*$/, '')}?name=${encodeURIComponent(asset.name)}`
    await github('POST', uploadUrl, { auth, body: asset.data, headers: { 'Content-Type': asset.type } })
    console.log(`  subido ${asset.name}`)
  }
  const published = await github('PATCH', `${API}/releases/${draft.id}`, {
    auth,
    body: JSON.stringify({ draft: false, make_latest: release.latest ? 'true' : 'false' }),
  })
  console.log(`Publicado: ${published.html_url}`)
} catch (error) {
  const reason = error?.cause?.code ?? error?.message ?? String(error)
  console.error(`ERROR: ${reason}`)
  if (draft) {
    // Solo si sigue siendo borrador: si la publicación llegó a hacerse y solo se perdió la respuesta, se deja.
    try {
      if (await deleteDraft(auth, draft.id, release.tag)) {
        console.error('Se ha borrado el borrador a medias: nadie ha recibido nada. Se puede repetir sin más.')
      } else {
        console.error(`La publicación ${release.tag} ya no es un borrador: revísala en GitHub antes de repetir.`)
      }
    } catch (cleanup) {
      console.error(`No se pudo borrar el borrador (id ${draft.id}): ${cleanup?.cause?.code ?? cleanup?.message}. Al repetir se borrará solo.`)
    }
  }
  process.exit(1)
}
