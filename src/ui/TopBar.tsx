import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/** The iPhone top: a slim bar that stays put (safe area + 44pt), and a large title that scrolls with the page.
 *  Put a `.large-title` (with its h1) right after this bar. Once the h1 slides under the bar the small title fades in;
 *  once anything scrolls, a soft fade of the ground sits behind the bar. No frosted glass. */
export function TopBar({ title, left, right }: { title: string; left?: ReactNode; right?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [st, setSt] = useState({ scrolled: false, tucked: false });
  const cur = useRef(st);
  useLayoutEffect(() => {
    const bar = ref.current; if (!bar) return;
    // the page that scrolls: the nearest box that scrolls on its own (Chats, Play), else the document (You, Saved)
    let box: HTMLElement | null = bar.parentElement;
    while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    const f = () => {
      const top = box ? box.scrollTop : window.scrollY;
      const h1 = bar.parentElement?.querySelector('.large-title h1');
      const tucked = h1 ? h1.getBoundingClientRect().bottom <= bar.getBoundingClientRect().bottom + 2 : top > 40;
      const scrolled = top > 4;
      if (tucked !== cur.current.tucked || scrolled !== cur.current.scrolled) { cur.current = { scrolled, tucked }; setSt(cur.current); }
    };
    f();
    const t: HTMLElement | Window = box || window;
    t.addEventListener('scroll', f, { passive: true }); window.addEventListener('resize', f);
    return () => { t.removeEventListener('scroll', f); window.removeEventListener('resize', f); };
  }, []);
  return (
    <div ref={ref} className={`top-bar ${st.scrolled ? 'scrolled' : ''} ${st.tucked ? 'tucked' : ''}`}>
      <div className="tb-side">{left}</div>
      <b className="tb-title" aria-hidden="true">{title}</b>
      <div className="tb-side end">{right}</div>
    </div>
  );
}
