import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectDirectory = fileURLToPath(new URL('..', import.meta.url))
const tauriCli = join(projectDirectory, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')
const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
const cargoDirectory = join(homedir(), '.cargo', 'bin')
const childEnvironment = {
  ...process.env,
  [pathKey]: `${cargoDirectory}${delimiter}${process.env[pathKey] ?? ''}`,
}

// Firma del actualizador: la clave privada vive fuera del repositorio. Sin ella, `tauri build` falla al firmar
// (createUpdaterArtifacts), así que se avisa con claridad en vez de dejar un error críptico.
const signingKey = join(homedir(), '.tauri', 'mysic-updater.key')
if (!childEnvironment.TAURI_SIGNING_PRIVATE_KEY) {
  if (existsSync(signingKey)) {
    childEnvironment.TAURI_SIGNING_PRIVATE_KEY = signingKey
    childEnvironment.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= ''
  } else if (process.argv[2] === 'build') {
    console.error(`Falta la clave de firma del actualizador: ${signingKey} (o la variable TAURI_SIGNING_PRIVATE_KEY).`)
    process.exit(1)
  }
}

const tauri = spawn(process.execPath, [tauriCli, ...process.argv.slice(2)], {
  cwd: projectDirectory,
  env: childEnvironment,
  stdio: 'inherit',
})

tauri.on('error', (error) => {
  console.error(`No se pudo iniciar Tauri: ${error.message}`)
  process.exit(1)
})

tauri.on('exit', (code) => process.exit(code ?? 1))
