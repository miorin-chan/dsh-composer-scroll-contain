/**
 * Browser half of `dsh-composer-scroll-contain`.
 *
 * Two mechanisms carry a draft's scrolling to the conversation. For a wheel, DSH's InputBar listens on the
 * draft scrollport and adds the delta to `[data-conversation-scroll]` at the draft's edge
 * (`installDraftWheel` in dsh-client-ui-conversation 0.3.0-rc.4, `src/client/input/editor/view-binding.ts`).
 * For touch, the browser chains the scroll natively. This module stops both while the draft overflows.
 * A draft that fits has nothing to scroll, so it keeps passing the gesture to the conversation.
 *
 * `[data-composer-card]` and `[data-input-scroll]` are DSH markup without a declared contract. When either is
 * missing, the module leaves DSH as shipped. Check both, and the wheel listener, after a DSH upgrade.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import { createElement, useEffect, useRef } from 'react'

const slot = 'conversation.input.overlay'
export const inject = ['slots'] satisfies (keyof Context)[]
type PluginContext = Pick<Context, (typeof inject)[number]>

export function apply(ctx: PluginContext) {
  ctx.slots.inject(slot, () => ctx.slots.register({ name: slot, id: 'dsh-composer-scroll-contain' }, ScrollContainment))
}

function ScrollContainment() {
  const anchor = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const scroller = anchor.current?.closest('[data-composer-card]')?.querySelector<HTMLElement>('[data-input-scroll]')
    return scroller == null ? undefined : containScroll(scroller)
  }, [])
  return createElement('span', { hidden: true, ref: anchor })
}

/** Keep wheel and touch scrolling inside `scroller` while its content overflows; returns the cleanup. */
function containScroll(scroller: HTMLElement): () => void {
  // DSH counts the last pixel as the end of the draft, so a 1px overflow is still a draft that fits.
  const overflows = () => scroller.scrollHeight - scroller.clientHeight > 1

  // Stopping in the capture phase skips DSH's bubble listener on this same element. The native scroll still runs.
  const onWheel = (event: WheelEvent) => {
    if (overflows()) event.stopPropagation()
  }
  scroller.addEventListener('wheel', onWheel, { capture: true, passive: true })

  // Current Chrome applies `contain` to scrollports without overflow too, which would trap touch on a short draft.
  const observer = new ResizeObserver(() => {
    scroller.style.overscrollBehaviorY = overflows() ? 'contain' : ''
  })
  for (const box of [scroller, ...scroller.children]) observer.observe(box)

  return () => {
    observer.disconnect()
    scroller.removeEventListener('wheel', onWheel, true)
    scroller.style.overscrollBehaviorY = ''
  }
}
