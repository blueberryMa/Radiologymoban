const { app, BrowserWindow, ipcMain, Menu } = require('electron')
const path = require('path')
const fs = require('fs')
const { spawn } = require('child_process')
const os = require('os')

const isDev = !app.isPackaged
const devServerUrl = process.env.VITE_DEV_SERVER_URL

// 关闭 GPU 硬件加速：部分 Windows 机器（尤其显卡驱动较旧/虚拟机环境）在 Electron/Chromium
// 使用硬件加速渲染下拉弹窗（如原生 datalist、select）时，GPU 进程偶发崩溃会导致整个窗口
// 瞬间消失（表现为“闪退”）。禁用硬件加速改用软件渲染，牺牲少量渲染性能换取稳定性。
app.disableHardwareAcceleration()

// 模板按大类（CT / DR / MR）分文件存放于 templates 文件夹，方便后续单独替换/新增某一类。
// 要更新某个大类的模板，只需用同样格式的 XML 覆盖 resources/templates/<CATEGORY>.xml，重启软件即可生效。
const TEMPLATE_CATEGORIES = ['CT', 'DR', 'MR']

function readTemplateFile(fileName) {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'templates', fileName) : null,
    path.join(__dirname, '..', 'public', 'templates', fileName),
    path.join(__dirname, '..', 'dist', 'templates', fileName),
  ].filter(Boolean)

  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8')
    } catch {
      /* 忽略，尝试下一个候选路径 */
    }
  }
  return ''
}

function getTemplates() {
  const result = {}
  for (const cat of TEMPLATE_CATEGORIES) {
    result[cat] = readTemplateFile(`${cat}.xml`)
  }
  return result
}

ipcMain.handle('get-templates', () => getTemplates())

function runPacsBridge(action, payload) {
  return new Promise((resolve, reject) => {
    const ps1 = path.join(__dirname, 'pacs_bridge.ps1')
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, '-Action', action]
    let payloadPath = ''
    if (payload) {
      payloadPath = path.join(os.tmpdir(), 'pacs_payload.json')
      fs.writeFileSync(payloadPath, JSON.stringify(payload))
      args.push('-PayloadPath', payloadPath)
    }
    let out = '', err = ''
    const child = spawn('powershell', args, { windowsHide: true, cwd: path.dirname(ps1) })
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('error', reject)
    child.on('close', (code) => {
      if (payloadPath) {
        try { fs.unlinkSync(payloadPath) } catch {}
      }
      if (code !== 0 && !out.trim()) {
        return reject(new Error(err || `PowerShell exited ${code}`))
      }
      const line = out.trim().split('\n').pop() || '{}'
      try {
        resolve(JSON.parse(line))
      } catch (e) {
        reject(new Error(`${err}\n${out}`))
      }
    })
  })
}

let mainWindow = null

// 拉起 powershell.exe（即使隐藏窗口）也会短暂抢占 Windows 的前台/键盘焦点，
// 导致子进程结束后我们的 Electron 窗口失去焦点，表现为“提取完之后打字打不进去”。
// 这里在每次 PACS 操作完成后，主动把焦点抢回主窗口。
function refocusMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const doFocus = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    // window.focus() 只能让整个窗口拿到系统焦点，键盘事件真正落到网页 DOM
    // 还要靠 webContents 自己的焦点；否则会出现“窗口看起来是激活的，但打字打不进去”。
    mainWindow.webContents.focus()
  }
  doFocus()
  // 子进程刚退出的一瞬间，Windows 有时还没把前台锁释放干净，
  // 稍等一小段时间后再抢一次，确保焦点稳定落回来。
  setTimeout(doFocus, 150)
}

ipcMain.handle('pacs-pick', () => runPacsBridge('pick').finally(refocusMainWindow))
ipcMain.handle('pacs-fetch', () => runPacsBridge('fetch').finally(refocusMainWindow))
ipcMain.handle('pacs-push', (_, describe, diagnose) =>
  runPacsBridge('push', { describe, diagnose }).finally(refocusMainWindow)
)

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 600,
    autoHideMenuBar: true,
    title: '影像诊断报告系统',
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      // 关闭内置拼写检查：拼写检查在右键菜单/组合键操作时会调用系统词典与原生菜单，
      // 在软件渲染（已禁用GPU加速）下偶发导致渲染进程崩溃，表现为输入框突然无法选中/闪退。
      spellcheck: false,
    },
  })
  mainWindow = win

  Menu.setApplicationMenu(null)

  // 兜底：若渲染进程意外崩溃（如极端情况下的 GPU/内存问题），自动重新加载页面，
  // 避免用户看到的是窗口直接消失/无响应，而是自动恢复到可用状态（未保存的编辑内容会丢失）。
  win.webContents.on('render-process-gone', (_event, details) => {
    console.error('渲染进程崩溃：', details)
    if (!win.isDestroyed()) {
      if (isDev && devServerUrl) {
        win.loadURL(devServerUrl)
      } else {
        win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
      }
    }
  })

  if (isDev && devServerUrl) {
    win.loadURL(devServerUrl)
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
}

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
