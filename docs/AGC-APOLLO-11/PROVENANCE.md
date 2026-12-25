# Apollo 11 AGC 源码归档（用于 1.5 背景动效）

- 来源仓库：<https://github.com/chrislgarry/Apollo-11>
- 抓取日期：2026-12-25
- 抓取 commit：`d2474c779319edc653d745d397222b99431ca57f`（见 `UPSTREAM-COMMIT.txt`）
- 许可：仓库 `LICENSE.md` 为 **Public Domain Mark 1.0**；各 `.agc` 文件头也写明 `Copyright: Public domain.`
- 性质：这是 Virtual AGC 与 MIT Museum 从原始打印件整理、校对过的 Apollo 11 制导计算机（AGC）源码转写；指令舱程序 **Comanche055 / Colossus 2A** 与登月舱程序 **Luminary099 / Luminary 1A**，原始汇编器为 yaYUL。

## 本归档包含

- `Luminary099/`：91 个文件（90 个 `.agc` + 原始 `README.md`）
- `Comanche055/`：86 个文件（85 个 `.agc` + 原始 `README.md`）
- `LICENSE.md`、`UPSTREAM-COMMIT.txt`、本说明

上游仓库的其它内容（翻译、CI、脚本等）未复制进本目录。`.agc` 原文未改动；生成运行时数据时才把 tab 展开为 4 个空格。
175 个 `.agc` 文件的逐个 SHA-256（按相对路径排序）拼成的总校验值：`8cd6eab9bf1913101bdb1441389a3667f3ed66d47972ebc40041d0acca3bf02a`。

## 背景动效取样

`scripts/dev/build-agc-bg.js` 从这里读取 **17 个连续片段 / 302 行**（10 个 Luminary099、7 个 Comanche055），生成 `src/web/public/agc-bg-data.js`；数据里保留每个片段的源文件名与起止行号。第二轮「月面反射」另取两条仅悬停在反射路径上时才显示的 S-BAND ANTENNA (R05) 摘录：`Luminary099/S-BAND_ANTENNA_FOR_LM.agc` 行 38-39、46 与 `Comanche055/S-BAND_ANTENNA_FOR_CM.agc` 行 32、41-42（含 `# V 64 E GETS US HERE`）。背景由 `src/web/public/fx.js` 在 2D canvas 上绘制，运行时不联网、不执行任何 AGC 代码。

本目录仅用于开发追溯：`make-dist` 的 docs 白名单不会把它打进发布包；打包进包的是约 22.5 KB 的运行时摘录数据与约 192 KB 的月面亮度遮罩 `src/web/public/agc-moon-mask.png`（月照来源/许可见 `docs/THIRD-PARTY.md` 与 `docs/FEATURES/F-20261225-01-AGC源码背景.md`）。
