// ❯ clip < zh.md
// ❯ echo '测试中文内容文件能否复制使用 clip 命令，在 Windows 系统上' | clip
// 需要 bun 运行否则仍然有中文乱码

// clip 不支持中文，需要使用其他命令 powershell Set-Clipboard
import { type SpawnSyncReturns, spawnSync } from "node:child_process"

export const clipboard = {
  writeText: (text: string): SpawnSyncReturns<string> => {
    // 将内容通过管道传给 PowerShell 的 Set-Clipboard
    const result = spawnSync(
      "powershell",
      ["-NoProfile", "-Command", "$input | Set-Clipboard"],
      {
        input: text, // 将文件内容作为标准输入传入
        encoding: "utf8", // 告诉 Node.js 用 UTF-8 编码输入
        // shell: true,
      },
    )

    if (result.status !== 0) {
      // console.error("复制失败:", result)
      throw new Error(`writeText failed: ${result.stderr}`, { cause: result })
    }

    return result
  },
}

if (import.meta.main) {
  // clipboard.writeText("This is a test for clip English text in Windows system")
  clipboard.writeText(
    "测试中文内容文件能否复制使用 clip 命令，在 Windows 系统上",
  )
  console.log("已成功复制到剪贴板")
}
