# 项目文档

- [产品设计](../DESIGN.md)记录目标体验与成功标准。
- [项目约定](../AGENTS.local.md)记录开发与验证规则。

## 滚动为什么会外溢

滚轮和触屏经由两条路径到达聊天页面，需要分别处理。

- **滚轮和触控板**：DSH 的 `InputBar` 在草稿滚动区监听 `wheel`。
  草稿到达边缘后，它把滚动量直接加到 `[data-conversation-scroll]`。
  这段逻辑是 `@deepseek-ai/dsh-client-ui-conversation` 0.3.0-rc.4 的 `installDraftWheel`，
  位于 `src/client/input/editor/view-binding.ts`。
  它由脚本完成，单靠 CSS 的 `overscroll-behavior` 拦不住。
- **触屏**：浏览器原生的滚动链把手势交给外层滚动区。

插件通过 `conversation.input.overlay` 插槽找到所在卡片的 `[data-input-scroll]`。
草稿溢出时，它在捕获阶段停止 `wheel` 事件继续传播，DSH 的监听器因此收不到事件，浏览器仍会滚动草稿。
同时设置 `overscroll-behavior-y: contain`，切断原生滚动链。

`contain` 只在草稿溢出时设置，由 `ResizeObserver` 随内容高度切换。
新版 Chrome 对没有溢出的滚动区也应用 `contain`，一直设置会让短草稿拦住触屏手势。

`[data-composer-card]` 和 `[data-input-scroll]` 是 DSH 的内部标记，没有公开契约。
找不到任一标记时，插件不做任何改动。

## 验证

[浏览器对照脚本](../fixtures/verify-scroll.mts)在一次性 Web profile 中，对装与不装插件的页面执行相同手势。
先构建插件，再从工作区根目录运行，约需 20 秒：

```sh
node plugins/dsh-composer-scroll-contain/fixtures/verify-scroll.mts
```

2026-12-21 在 DSH 0.3.0-rc.4 与无头 Chrome 159 中测得聊天页面的位移如下，触屏结果取整到百位：

| 手势 | 原生 | 启用插件 |
| --- | ---: | ---: |
| 滚轮，长草稿末行继续向下 400 px | 400 | 0 |
| 滚轮，长草稿首行继续向上 400 px | -400 | 0 |
| 滚轮，距末行 100 px 处向下 400 px | 300 | 0 |
| 触屏，长草稿末行继续向下 400 px | 400 | 0 |
| 触屏，长草稿首行继续向上 400 px | -400 | 0 |
| 触屏，距末行 100 px 处向下 400 px | 0 | 0 |
| 滚轮和触屏，短草稿上下滚动 400 px | ±400 | ±400 |

倒数第二行两边都是 0，因为浏览器会把一次触屏手势留在它开始的滚动区内。
在插件页停用后不刷新页面，滚轮的各项结果与原生一致。
触控板与滚轮产生同一种事件，未单独实测。
触屏为 Chrome 的模拟手势，尚未在 iOS Safari 真机和桌面版应用中验证。

升级 DSH 后运行 `npm test`、`npm run check` 和上述脚本，复核两个内部标记与滚轮监听的位置。
