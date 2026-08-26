# 影像诊断报告系统

东软风格的放射/影像诊断报告编辑系统。左侧为模板树，右侧上半部分为**影像所见/描述**，下半部分为**诊断意见**。模板数据来自项目根目录的 `moban` 文件。

## 功能

- **模板树**：解析 `moban`（XML）中的多级分类模板，支持展开/折叠、关键词搜索、常用模板（★）标记。
- **一键套用模板**：点击叶子模板，自动把 `{title:DESCRIBE}`、`{title:DIAGNOSE}` 等分节内容填入右侧对应区域。
- **替换 / 追加**两种填入模式。
- **患者信息**录入（姓名、性别、年龄、检查号、检查项目、设备、日期）。
- **复制**全文、**打印**（生成规范报告排版）、**清空**。

## 模板数据说明

`moban` 是 UTF-8 的 XML 文件，结构：

```
<root>
  <Item>            <!-- 分类目录 -->
    <TID/><PID/><TITLE/>
    <Item>          <!-- 叶子模板 -->
      <CONTENT><![CDATA[
        {title:DESCRIBE,描述} ...
        {title:DIAGNOSE,诊断} ...
        {title:ADVICE,建议} ...
        {title:VIEWUNDERMICROSCOPE,镜下见} ...
      ]]></CONTENT>
    </Item>
  </Item>
</root>
```

构建时会用到 `public/moban.xml`（由根目录 `moban` 复制而来）。**更新模板后需重新复制**：

```powershell
Copy-Item .\moban .\public\moban.xml -Force
```

## 开发运行

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # 生产构建
```

## 打包为离线可用的 Windows 便携版（推荐）

目标机器**无需 Python、无需 Node、无需联网**，一键双击即用：

```bash
npm run pack
```

产物在 `release/影像诊断报告系统/`：
- `影像诊断报告系统.exe` —— 双击即运行的主程序
- `resources/moban.xml` —— 模板数据（可用文本编辑器按同格式增改，重启生效）
- `使用说明.txt`

把整个 `影像诊断报告系统` 文件夹（或 `release/影像诊断报告系统-便携版.zip` 解压后）拷贝到离线电脑，双击 exe 即可。

> 说明：未使用 `electron-builder` 的安装包目标，因为其 `winCodeSign` 组件在非管理员 Windows 上解压 macOS 符号链接会报权限错误。`npm run pack` 通过手工组装 Electron 运行时绕开该问题，脚本见 `scripts/pack-portable.ps1`。

## 技术栈

React 18 + Vite 5 + TailwindCSS 3 + lucide-react + Electron 31。作者：小马医。
