// Keeps what a region shows as its room changes, by a layout, a width, or a row that comes or goes
// beside it: a region that follows its end stays at its end, and any other, or one scrolled away
// from its end, keeps the line at its top there, however the lines above it now break. The place is
// noted as the region is scrolled and as its content changes, and set before the next paint. A
// change taken back gives the first place back, for a place set here is no new one. The thread of a
// chat (views/chat.ts), the list of all chats (all-chats.ts), and a text (views/item.ts) stand on
// it.
// See ../../docs/client.md

const NEAR = 2;

interface Mark {
  node: Element | Text;
  at: number;
  top: number;
}

const isDrawn = (node: Node): node is Element | Text =>
  node instanceof Element || node instanceof Text;

function boxOf(node: Element | Text, from?: number, to?: number): DOMRect {
  if (node instanceof Element) return node.getBoundingClientRect();
  const range = document.createRange();
  range.setStart(node, from ?? 0);
  range.setEnd(node, to ?? node.length);
  return range.getBoundingClientRect();
}

function firstBeneath(text: Text, line: number): number {
  let from = 0;
  let to = text.length - 1;
  while (from < to) {
    const middle = (from + to) >> 1;
    if (boxOf(text, 0, middle + 1).bottom > line) to = middle;
    else from = middle + 1;
  }
  return from;
}

/** Keeps the place of the region `region`, which scrolls, from now until `signal` aborts;
 * `followsEnd`, whether it stays at its end while it is there. */
export class KeptPlace {
  readonly #region: Element;
  readonly #followsEnd: boolean;
  #mark: Mark | undefined;
  #isAtEnd: boolean;
  #set: number | undefined;
  #width = 0;
  #height = 0;
  #isAway = true;

  constructor(region: Element, { followsEnd }: { followsEnd: boolean }, signal: AbortSignal) {
    this.#region = region;
    this.#followsEnd = followsEnd;
    this.#isAtEnd = followsEnd;
    const sized = new ResizeObserver(() => this.#resized());
    sized.observe(region);
    const changed = new MutationObserver(() => {
      if (this.#isSized && this.#isEnd) this.moved();
      else this.#note();
    });
    changed.observe(region, { childList: true, characterData: true, subtree: true });
    region.addEventListener("scroll", () => this.#note(), { signal });
    signal.addEventListener("abort", () => {
      sized.disconnect();
      changed.disconnect();
    });
  }

  /** Takes where the region stands now, brought there by the page, as its place. */
  moved(): void {
    const { clientWidth, clientHeight } = this.#region;
    if (clientHeight === 0) return;
    this.#width = clientWidth;
    this.#height = clientHeight;
    this.#isAway = false;
    this.#set = undefined;
    this.#isAtEnd = this.#followsEnd && this.#isEnd;
    this.#mark = this.#isAtEnd || this.#region.scrollTop === 0 ? undefined : this.#atTop();
  }

  /** Puts the region where it was, unless it is out of sight. */
  keep(): void {
    const region = this.#region;
    if (region.clientHeight === 0) return;
    if (this.#isAtEnd) region.scrollTop = region.scrollHeight;
    else if (!this.#mark) region.scrollTop = 0;
    else if (this.#mark.node.isConnected) {
      const { node, at, top } = this.#mark;
      const { height, top: now } = boxOf(node, at, at + 1);
      if (height > 0) region.scrollTop += now - this.#line - top;
    }
    this.#set = region.scrollTop;
  }

  get #line(): number {
    return this.#region.getBoundingClientRect().top + this.#region.clientTop;
  }

  get #isEnd(): boolean {
    const { clientHeight, scrollHeight, scrollTop } = this.#region;
    return scrollHeight - clientHeight - scrollTop <= NEAR;
  }

  get #isSized(): boolean {
    const { clientWidth, clientHeight } = this.#region;
    return this.#isAway || clientWidth !== this.#width || clientHeight !== this.#height;
  }

  #resized(): void {
    const { clientWidth, clientHeight } = this.#region;
    this.#isAway ||= clientHeight === 0;
    if (clientHeight === 0 || !this.#isSized) return;
    this.#isAway = false;
    this.#width = clientWidth;
    this.#height = clientHeight;
    this.keep();
  }

  #note(): void {
    if (this.#isSized) return;
    const isKept = this.#region.scrollTop === this.#set;
    if (!isKept || this.#mark?.node.isConnected === false) this.moved();
  }

  #atTop(): Mark | undefined {
    const line = this.#line;
    let node: Element | Text | undefined;
    let next: Element | Text | undefined = this.#region;
    while (next) {
      node = next;
      next = [...node.childNodes].filter(isDrawn).find((child) => {
        const { height, bottom } = boxOf(child);
        return height > 0 && bottom > line + 1;
      });
    }
    if (!node || node === this.#region) return undefined;
    const at = node instanceof Text ? firstBeneath(node, line + 1) : 0;
    return { node, at, top: boxOf(node, at, at + 1).top - line };
  }
}
