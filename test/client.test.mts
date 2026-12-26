import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestContext, loadClientBundle } from '@miorin/dsh-plugin-test-kit'

/** A draft scrollport that records what the plugin installs on it. */
function fakeScroller() {
  const listeners = new Set()
  return {
    clientHeight: 336,
    scrollHeight: 336,
    style: { overscrollBehaviorY: '' },
    children: [{}],
    listeners,
    addEventListener(type, listener, options) {
      assert.equal(type, 'wheel')
      assert.equal(options.capture, true, "only capture runs before DSH's listener on the same element")
      listeners.add(listener)
    },
    removeEventListener(type, listener, capture) {
      assert.equal(type, 'wheel')
      assert.equal(capture, true)
      listeners.delete(listener)
    },
  }
}

/** Load client.js, mount its slot entry beside `scroller`, and return handles on what it installed. */
function mount(scroller) {
  const card = { querySelector(selector) { assert.equal(selector, '[data-input-scroll]'); return scroller } }
  const anchor = { current: { closest(selector) { assert.equal(selector, '[data-composer-card]'); return card } } }
  const observers = []
  class ResizeObserver {
    boxes = []
    resize
    constructor(resize) { this.resize = resize; observers.push(this) }
    observe(box) { this.boxes.push(box) }
    disconnect() { this.boxes = [] }
  }
  let unmount
  const react = {
    createElement: () => null,
    useRef: () => anchor,
    useEffect(run) { unmount = run() },
  }
  const ctx = createTestContext()
  const prevResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver')
  Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserver, configurable: true, writable: true })
  try {
    const bundle = loadClientBundle(new URL('../client.js', import.meta.url), {
      expectedId: '@miorin/dsh-composer-scroll-contain',
      react,
    })
    bundle.plugin.apply(ctx)
    const entry = ctx.slots.require('conversation.input.overlay')
    assert.equal(entry.options.id, 'dsh-composer-scroll-contain')
    entry.component({})
    return {
      observers,
      unmount,
      dispose() {
        ctx.disposeSync()
        ctx.assertClean()
      },
    }
  } finally {
    if (prevResizeObserver) Object.defineProperty(globalThis, 'ResizeObserver', prevResizeObserver)
    else Reflect.deleteProperty(globalThis, 'ResizeObserver')
  }
}

/** Whether the wheel event is kept from DSH's forwarding listener. */
function wheelStopped(scroller) {
  let stopped = false
  for (const listener of scroller.listeners) listener({ stopPropagation() { stopped = true } })
  return stopped
}

test('contains wheel and touch only while the draft overflows', () => {
  const scroller = fakeScroller()
  const { observers: [observer] } = mount(scroller)
  assert.deepEqual(observer.boxes, [scroller, ...scroller.children])

  for (const [scrollHeight, contained] of [[336, false], [337, false], [338, true], [900, true], [336, false]]) {
    scroller.scrollHeight = scrollHeight
    observer.resize()
    assert.equal(wheelStopped(scroller), contained, `wheel at ${scrollHeight}px`)
    assert.equal(scroller.style.overscrollBehaviorY, contained ? 'contain' : '', `touch at ${scrollHeight}px`)
  }
})

test('restores native scrolling on unload', () => {
  const scroller = fakeScroller()
  scroller.scrollHeight = 900
  const { observers: [observer], unmount, dispose } = mount(scroller)
  observer.resize()
  unmount()
  assert.equal(scroller.listeners.size, 0)
  assert.equal(observer.boxes.length, 0)
  assert.equal(scroller.style.overscrollBehaviorY, '')
  dispose()
})

test('leaves DSH as shipped when the draft scrollport is missing', () => {
  const { observers, unmount } = mount(null)
  assert.equal(observers.length, 0)
  assert.equal(unmount, undefined)
})
