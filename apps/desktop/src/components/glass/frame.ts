/** Keep optical overscan out of layout and pin the paint frame to its scrollport. */
export function bindGlassFrame(host: HTMLElement, frame: HTMLElement) {
  let stopped = false;
  const pin = () => {
    frame.style.translate = host.scrollLeft || host.scrollTop
      ? `${host.scrollLeft}px ${host.scrollTop}px` : "";
  };
  const measure = () => {
    if (stopped) return;
    const { scrollLeft, scrollTop } = host;
    // A translated frame must not preserve an old scroll extent after content
    // shrinks or the viewport grows. Clamp against content with the frame at rest.
    frame.style.translate = "";
    host.scrollLeft = scrollLeft;
    host.scrollTop = scrollTop;
    pin();
  };
  const resize = new ResizeObserver(measure);
  const observeContent = () => {
    resize.disconnect();
    resize.observe(host);
    for (const child of host.children) if (child !== frame) resize.observe(child);
  };
  const mutations = new MutationObserver(records => {
    if (records.some(record => record.target === host && record.type === "childList")) observeContent();
    measure();
  });
  observeContent();
  // Text/content changes can change scroll extents without resizing the host.
  // Ignore attributes: the renderer writes styles each animation frame.
  mutations.observe(host, { subtree: true, childList: true, characterData: true });
  host.addEventListener("scroll", pin, { passive: true });
  measure();
  return () => {
    stopped = true;
    host.removeEventListener("scroll", pin);
    resize.disconnect();
    mutations.disconnect();
    frame.style.translate = "";
  };
}
