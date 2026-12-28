import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const CLIPBOARD_TIMEOUT_MS = 5_000

export interface ClipboardAdapter {
  readText(): Promise<string>
  writeText(text: string): Promise<void>
}

function runWithStdin(
  command: string,
  args: readonly string[],
  input: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['pipe', 'ignore', 'pipe'],
      windowsHide: true
    })
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`Clipboard write timed out (${command})`))
    }, CLIPBOARD_TIMEOUT_MS)

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) {
        resolve()
      } else {
        reject(new Error(stderr.trim() || `${command} exited with code ${code}`))
      }
    })

    child.stdin.end(input, 'utf8')
  })
}

export function createSystemClipboard(platform: NodeJS.Platform = process.platform): ClipboardAdapter {
  return {
    async readText(): Promise<string> {
      if (platform === 'win32') {
        const { stdout } = await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $v = Get-Clipboard -Raw; if ($null -ne $v) { [Console]::Out.Write($v) }'
          ],
          { timeout: CLIPBOARD_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024, windowsHide: true }
        )
        return stdout
      }
      if (platform === 'darwin') {
        const { stdout } = await execFileAsync('pbpaste', [], {
          timeout: CLIPBOARD_TIMEOUT_MS,
          maxBuffer: 2 * 1024 * 1024
        })
        return stdout
      }
      try {
        const { stdout } = await execFileAsync('wl-paste', ['--no-newline'], {
          timeout: CLIPBOARD_TIMEOUT_MS,
          maxBuffer: 2 * 1024 * 1024
        })
        return stdout
      } catch {
        const { stdout } = await execFileAsync('xclip', ['-selection', 'clipboard', '-o'], {
          timeout: CLIPBOARD_TIMEOUT_MS,
          maxBuffer: 2 * 1024 * 1024
        })
        return stdout
      }
    },

    async writeText(text: string): Promise<void> {
      if (platform === 'win32') {
        await runWithStdin(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '[Console]::InputEncoding = [System.Text.Encoding]::UTF8; $t = [Console]::In.ReadToEnd(); Set-Clipboard -Value $t'
          ],
          text
        )
        return
      }
      if (platform === 'darwin') {
        await runWithStdin('pbcopy', [], text)
        return
      }
      try {
        await runWithStdin('wl-copy', [], text)
      } catch {
        await runWithStdin('xclip', ['-selection', 'clipboard'], text)
      }
    }
  }
}
