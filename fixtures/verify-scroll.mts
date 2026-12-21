/**
 * Live headless-Chrome check of where wheel and touch scrolling over the composer goes.
 * It drives the same gestures through two disposable DSH Web profiles, one with an inert bundle
 * and one with this plugin, then turns the plugin off in Plugins and repeats them.
 *
 * Build the plugin first, then run from the workspace root, outside a sandbox that forbids local ports:
 *   node plugins/dsh-composer-scroll-contain/fixtures/verify-scroll.mts
 */
import assert from 'node:assert/strict'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  byText, click, clickControl, composer, fixtureText, open, openPlugins, prepare, q, sessionRow, sleep,
  startDemoConversation, withEnvironment, writeInertBundle, type Page,
} from '../../../packages/dsh-plugin-shots/dist/index.js'

const pluginDir = fileURLToPath(new URL('..', import.meta.url))
const text = fixtureText('zh')
const packageName = '@miorin/dsh-composer-scroll-contain'
const scroller = q('[data-composer-card] [data-input-scroll]')
const host = `${scroller}.closest('[data-conversation-scroll]')`
const lines = (count: number) => Array.from({ length: count }, (_, index) => `第 ${index + 1} 行草稿`).join('\n')

type Input = 'wheel' | 'touch'
interface Moved { readonly draft: number, readonly chat: number }

const positions = async (page: Page) =>
  await page.eval(`({ draft: ${scroller}.scrollTop, chat: ${host}.scrollTop })`) as Moved

/** Replace the whole draft. A long draft extends past its scrollport, so focus it directly instead of clicking. */
async function setDraft(page: Page, count: number) {
  await page.eval(`${q(composer)}.focus()`)
  await sleep(150) // Lexical adopts the DOM selection on the next selectionchange.
  if (await page.eval(`${q(composer)}.innerText.trim() !== ''`)) {
    const selectAll = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: process.platform === 'darwin' ? 4 : 2 }
    await page.session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...selectAll, commands: ['selectAll'] })
    await page.session.send('Input.dispatchKeyEvent', { type: 'keyUp', ...selectAll })
    await sleep(150)
  }
  await page.session.send('Input.insertText', { text: lines(count) })
  await page.waitFor(`(() => {
    const found = ${q(composer)}.innerText.match(/第 \\d+ 行草稿/g) ?? []
    return found.length === ${count}
  })()`)
  await sleep(300)
}

/** Scroll `delta` px over the draft from a known position; positive values move towards the end. */
async function gesture(page: Page, input: Input, from: 'top' | 'nearEnd' | 'end', delta: number): Promise<Moved> {
  await page.eval(`(() => {
    const draft = ${scroller}, chat = ${host}
    draft.scrollTop = ${{ top: '0', nearEnd: 'draft.scrollHeight - draft.clientHeight - 100', end: 'draft.scrollHeight' }[from]}
    chat.scrollTop = (chat.scrollHeight - chat.clientHeight) / 2
  })()`)
  await sleep(300)
  const before = await positions(page)
  const point = await page.center(scroller)
  assert.ok(point, 'the draft scrollport has a box')
  if (input === 'wheel') {
    // Four notches, so a gesture that starts inside the draft still has notches left at its edge.
    for (let notch = 0; notch < 4; notch++) {
      await page.session.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...point, deltaX: 0, deltaY: delta / 4 })
      await sleep(150)
    }
  } else {
    const response = await page.session.send('Input.synthesizeScrollGesture', {
      ...point, yDistance: -delta, gestureSourceType: 'touch', preventFling: true, speed: 1200,
    })
    assert.equal(response.error, undefined, 'touch gesture')
  }
  await sleep(700)
  const after = await positions(page)
  return { draft: Math.round(after.draft - before.draft), chat: Math.round(after.chat - before.chat) }
}

async function measure(page: Page, input: Input) {
  await setDraft(page, 60)
  // `past` runs last: right after a touch gesture that moved the draft, headless Chrome may not chain the next one,
  // which would make the edge results look contained without the plugin.
  const long = {
    end: await gesture(page, input, 'end', 400),
    top: await gesture(page, input, 'top', -400),
    past: await gesture(page, input, 'nearEnd', 400),
  }
  await setDraft(page, 3)
  const short = { down: await gesture(page, input, 'top', 400), up: await gesture(page, input, 'top', -400) }
  return { long, short }
}

function verify(label: string, input: Input, { long, short }: Awaited<ReturnType<typeof measure>>, contained: boolean) {
  console.log(JSON.stringify({ label, long, short }))
  assert.equal(long.past.draft, 100, `${label}: the draft scrolls to its end`)
  // The browser keeps one touch gesture on the box where it started, so only a wheel spills over midway.
  if (contained || input === 'touch') assert.equal(long.past.chat, 0, `${label}: the chat stays once the draft ends`)
  else assert.ok(long.past.chat > 0, `${label}: DSH moves the chat once the draft ends`)
  for (const [edge, sign] of [['end', 1], ['top', -1]] as const) {
    assert.equal(long[edge].draft, 0, `${label}: the draft is already at its ${edge}`)
    if (contained) assert.equal(long[edge].chat, 0, `${label}: the chat stays at the draft's ${edge}`)
    else assert.ok(long[edge].chat * sign > 0, `${label}: DSH moves the chat at the draft's ${edge}`)
  }
  assert.ok(short.down.chat > 0 && short.up.chat < 0, `${label}: a short draft passes scrolling to the chat`)
}

/** Turn the plugin off in Plugins and return to the fixture session without reloading. */
async function disablePlugin(page: Page) {
  const toggle = q(`[data-plugin-package="${packageName}"] [role="switch"]`)
  await openPlugins(page)
  await clickControl(page, toggle, 'plugin switch')
  await page.waitFor(`${toggle}?.getAttribute('aria-checked') === 'false'`)
  await click(page, sessionRow(), 'fixture session')
  await page.waitFor(`Boolean(${scroller})`)
}

async function runCase(url: string, input: Input, contained: boolean) {
  const viewport = input === 'wheel'
    ? { width: 1440, height: 900, deviceScaleFactor: 1 }
    : { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }
  const page = await open(url, { viewport, scheme: 'light' })
  const label = `${contained ? 'plugin' : 'native'} ${input}`
  try {
    const welcome = byText(text.welcome)
    await page.waitFor(`Boolean(${welcome})`, 30_000)
    await click(page, welcome, 'welcome notice')
    await page.waitFor(`!(${welcome})`)
    await startDemoConversation(page)
    await page.waitFor(`${host}.scrollHeight > ${host}.clientHeight * 2`)
    verify(label, input, await measure(page, input), contained)
    if (contained && input === 'wheel') {
      await disablePlugin(page)
      verify('disabled wheel', input, await measure(page, input), false)
    }
    assert.deepEqual(page.errors().exceptions, [])
  } catch (error) {
    const shot = join(tmpdir(), `composer-scroll-${label.replace(' ', '-')}.png`)
    await page.shot(shot)
    throw new Error(`${label} failed; screenshot: ${shot}`, { cause: error })
  } finally {
    await page.close()
  }
}

const root = await mkdtemp(join(await realpath(tmpdir()), 'dsh-composer-scroll-'))
try {
  const inert = join(root, 'inert')
  await writeInertBundle(inert, 'dsh-inert-baseline', '对照')
  const reply = [text.reply, ...Array.from({ length: 80 }, (_, index) => `第 ${index + 1} 段回复，用来撑开聊天页面。`)].join('\n\n')

  // Each case owns a profile, so the four can run side by side.
  const cases = []
  for (const contained of [false, true]) {
    for (const input of ['wheel', 'touch'] as const) {
      const home = join(root, `home-${contained}-${input}`)
      const workspace = join(root, `project-${contained}-${input}`)
      await prepare(home, workspace, contained ? pluginDir : inert, false)
      cases.push({ home, workspace, input, contained })
    }
  }
  const results = await Promise.allSettled(cases.map(({ home, workspace, input, contained }) =>
    withEnvironment({ home, workspace }, { model: { reply } }, 'light', 'zh', url => runCase(url, input, contained))))
  const failures = results.flatMap(result => result.status === 'rejected' ? [result.reason as unknown] : [])
  if (failures.length > 0) throw new AggregateError(failures, 'composer scrolling check failed')
  console.log('composer scrolling verified')
} finally {
  await rm(root, { recursive: true, force: true })
}
