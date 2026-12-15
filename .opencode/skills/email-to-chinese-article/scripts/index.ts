#!/usr/bin/env node

import { existsSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { parseArgs, styleText } from "node:util"

import { clipboard } from "./clip.ts"
import { downloadImages } from "./image-downloader.ts"
import {
  articlesToMarkdown,
  extractLinksToMarkdown,
  extractTenTabsArticles,
  extractWiseReadArticles,
  type IArticle,
  searchTenTabsEmail,
  searchWisereadsEmail,
} from "./parse-email.node.ts"

const __dirname = import.meta.dirname
const getReadwiseJsonOutputPath = (volNum: string) =>
  resolve(__dirname, `../../../../readwise-weekly/generated/${volNum}.json`)

function printCliUsage() {
  console.log(styleText("green", "---\n# wisereads-weekly-parser\n---\n"))
  console.log(
    "> Extract and save articles json and parse to markdown from Wisereads weekly email.\n",
  )
  console.log(
    "Usage: bun --env-file .opencode/skills/imap-smtp-email/.env .opencode/skills/email-to-chinese-article/scripts/index.ts --vol=<volNum> [--title-with-url=true] [--download-images]",
  )
  console.log(
    "Example: bun --env-file .opencode/skills/imap-smtp-email/.env .opencode/skills/email-to-chinese-article/scripts/index.ts --vol=6 --title-with-url=true",
  )
}

function parseCliArg() {
  try {
    const { values } = parseArgs({
      allowNegative: true,
      options: {
        vol: {
          type: "string",
        },
        help: {
          type: "boolean",
          default: false,
        },
        verbose: {
          type: "boolean",
          default: false,
        },
        "title-with-url": {
          type: "string",
        },
        "download-images": {
          type: "boolean",
          default: false,
        },
        "ten-tabs-subject": {
          type: "string",
        },
      },
    })

    // console.log(values)

    return values
  } catch (parseError) {
    // @ts-expect-error
    console.error("❌ 参数校验失败:", parseError.message)
    console.log("")
    printCliUsage()
    process.exit(1)
  }
}

const isTenTabsRequired = false

main()

async function main() {
  const {
    vol: volNum = "",
    help,
    "title-with-url": titleWithUrl,
    "download-images": shouldDownloadImages,
    "ten-tabs-subject": tenTabsSubject,
  } = parseCliArg()

  if (help) {
    printCliUsage()
    process.exit(0)
  }

  // if not a number string or less than 1, throw error
  if (!/^\d+$/.test(volNum) || Number(volNum) < 1) {
    console.error(
      `Invalid volume number (${volNum}). Please provide a positive integer as the first argument.`,
    )
    console.log("")
    printCliUsage()

    process.exit(1)
  }

  if (isTenTabsRequired && !tenTabsSubject) {
    throw new Error("No --ten-tabs-subject provided.")
  }

  async function processWisereads(): Promise<{
    dir: string
    articles: IArticle[]
  }> {
    const outputPath = resolve(
      __dirname,
      `../../../../readwise-weekly/generated/${volNum}.json`,
    )
    if (existsSync(outputPath)) {
      console.log(`[Wisereads] File (${outputPath}) already exists return...`)
      const articles = await importArticles(outputPath)
      return { dir: dirname(outputPath), articles }
    }

    const html = await searchWisereadsEmail(Number(volNum))
    const articles = extractWiseReadArticles(html)

    if (!articles?.length) {
      throw new Error(`No article extracted for vol. ${volNum}`)
    }

    return {
      dir: await saveReadwiseArticles(
        volNum,
        articles,
        titleWithUrl !== "false",
        shouldDownloadImages ?? false,
      ),
      articles,
    }
  }

  async function processTenTabs(
    subject?: string,
  ): Promise<{ dir: string; articles: IArticle[] }> {
    if (!subject) {
      const outputPath = resolve(
        __dirname,
        `../../../../readwise-weekly-and-tentabs/generated/${"I_DON_T_CARE"}.json`,
      )
      const dir = dirname(outputPath)

      return { dir, articles: [] }
    }

    const fileName = toKebabCase(subject)
    const outputPath = resolve(
      __dirname,
      `../../../../readwise-weekly-and-tentabs/generated/${fileName}.json`,
    )
    if (existsSync(outputPath)) {
      console.log(`[TenTabs] File (${outputPath}) already exists return...`)
      const articles = await importArticles(outputPath)
      // console.log("articles:", articles)
      return { dir: dirname(outputPath), articles }
    }

    const html = await searchTenTabsEmail(subject)
    const articles = await extractTenTabsArticles(html)

    if (!articles?.length) {
      throw new Error(`No article extracted for subject. ${subject}`)
    }

    return {
      dir: await saveTenTabsArticles({
        subject: subject,
        articles,
      }),
      articles,
    }
  }

  try {
    const [
      { articles: wisereadsArticles },
      { dir: tenTabsDir, articles: tenTabsArticles },
    ] = await Promise.all([processWisereads(), processTenTabs(tenTabsSubject)])

    // join 2 md files write to readwise-weekly-and-tentabs/generated/{vol}-{subject}.md
    const outputPath = join(
      tenTabsDir,
      `${volNum}-${tenTabsSubject ? toKebabCase(tenTabsSubject) : "no-ten-tabs"}.md`,
    )

    const combinedArticles = [...wisereadsArticles, ...tenTabsArticles]
    const combinedMd = articlesToMarkdown(combinedArticles, {
      titleWithUrl: true,
    })

    await writeFile(outputPath, combinedMd)
    const zhMdFilepath = outputPath.replace(/\.md$/, ".zh.md")
    await writeFile(zhMdFilepath, "待翻译")
    console.log(
      `✅ ${tenTabsSubject ? "Combined" : "wisereads only"} markdown saved to ${outputPath}`,
    )
    clipboard.writeText(combinedMd)
    console.log(`✅ Markdown copied to clipboard`)
    console.log("翻译后放到", zhMdFilepath, ".zh.md")
  } catch (err) {
    console.error(err)
    process.exitCode = 1
    return
  }
}

async function saveReadwiseArticles(
  volNum: string,
  articles: IArticle[],
  titleWithUrl?: boolean,
  shouldDownloadImages?: boolean,
): Promise<string> {
  const readwiseJsonOutputPath = getReadwiseJsonOutputPath(volNum)
  const dir = dirname(readwiseJsonOutputPath)
  if (!existsSync(dir)) {
    throw new Error(`dir (${dir}) not exits`)
  }

  // 1. save json
  await writeFile(readwiseJsonOutputPath, JSON.stringify({ articles }, null, 2))
  console.log(`✅ articles json saved to ${readwiseJsonOutputPath}`)

  // 2. save markdown
  // const md = articlesToMarkdown(articles, {
  //   titleWithUrl: titleWithUrl ?? true,
  // })
  // const mdPath = readwiseJsonOutputPath.replace(".json", ".md")
  // await writeFile(mdPath, md)

  // const zhMdPath = readwiseJsonOutputPath.replace(".json", ".zh.md")
  // await writeFile(zhMdPath, "等待翻译")
  // console.log(`✅ articles saved to ${zhMdPath}`)

  // 3. save links (only when titleWithUrl is false, since true embeds URLs in titles)
  if (!titleWithUrl) {
    const linksPath = readwiseJsonOutputPath.replace(".json", ".links.md")
    const linksMd = extractLinksToMarkdown(articles)

    await writeFile(linksPath, linksMd)
    console.log(`✅ articles links saved to ${linksPath}`)
  }

  // 4. Save images (only when --download-images is true)
  if (shouldDownloadImages) {
    await downloadImages(Number(volNum), articles)
  }

  return dir
}

async function saveTenTabsArticles({
  subject,
  articles,
}: {
  subject: string
  articles: IArticle[]
}): Promise<string> {
  const fileName = toKebabCase(subject)
  const outputPath = resolve(
    __dirname,
    `../../../../readwise-weekly-and-tentabs/generated/${fileName}.json`,
  )
  const dir = dirname(outputPath)
  if (!existsSync(dir)) {
    throw new Error(`dir (${dir}) not exits`)
  }

  // 1. save json
  await writeFile(outputPath, JSON.stringify({ articles }, null, 2))
  console.log(`✅ articles json saved to ${outputPath}`)

  // 2. save markdown
  // const md = articlesToMarkdown(articles, {
  //   titleWithUrl: true,
  // })
  // const mdPath = outputPath.replace(".json", ".md")
  // await writeFile(mdPath, md)
  // console.log(`✅ articles saved to ${mdPath}`)

  return dir
}

function toKebabCase(str: string): string {
  return str
    .trim() // 去除首尾空格
    .toLowerCase() // 转小写
    .replace(/[^a-z0-9\s]/g, "") // 只保留字母、数字、空格
    .replace(/\s+/g, "-") // 空格转连字符
    .replace(/-+/g, "-") // 防止多个连字符
}

// const text = "Why Are We Always Charging Our Phone Batteries? "
// console.log(toKebabCase(text))
// 输出: "why-are-we-always-charging-our-phone-batteries"

async function importArticles(jsonPath: string): Promise<IArticle[]> {
  const articles = await import(jsonPath).then(
    (mod) => mod.default.articles as IArticle[],
  )

  return articles
}
