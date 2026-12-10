// Draws a visible cursor, click ripples and a brief outline on the clicked element, so a recording
// shows where each click lands. Injected into every page by recording.rb.
;(() => {
  if (window.__recordingCursor) return
  window.__recordingCursor = true

  const start = () => {
    const root = document.documentElement
    const style = document.createElement("style")
    style.textContent = `
      #recording-layer { position: fixed; inset: 0; width: 100vw; height: 100vh; max-width: none; max-height: none;
        margin: 0; padding: 0; border: 0; background: transparent; overflow: visible; pointer-events: none;
        z-index: 2147483647; }
      #recording-cursor { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none;
        width: 26px; height: 26px; transform-origin: 3px 2px; transition: transform 120ms ease;
        filter: drop-shadow(0 2px 3px rgba(0,0,0,.35)); }
      #recording-cursor.pressed { transform: scale(.82); }
      .recording-ripple { position: fixed; z-index: 2147483646; pointer-events: none; width: 44px; height: 44px;
        margin: -22px 0 0 -22px; border-radius: 50%; transform: scale(.25); opacity: 1;
        animation: recording-ripple 550ms cubic-bezier(.2,.7,.3,1) forwards; }
      .recording-ripple--fill { background: rgba(44,95,158,.38); box-shadow: 0 0 0 2.5px rgba(44,95,158,.8); }
      .recording-ripple--echo { box-shadow: 0 0 0 2px rgba(44,95,158,.6); animation-delay: 110ms; }
      @keyframes recording-ripple { to { transform: scale(1.35); opacity: 0; } }
    `
    root.appendChild(style)

    // Open popovers and modal dialogs sit in the browser's top layer, above any z-index, so the cursor
    // and ripples live in a popover of their own that is re-opened last whenever another one opens.
    const layer = document.createElement("div")
    layer.id = "recording-layer"
    layer.popover = "manual"
    root.appendChild(layer)
    const raise = () => {
      if (!layer.isConnected) root.appendChild(layer)
      try {
        if (layer.matches(":popover-open")) layer.hidePopover()
        layer.showPopover()
      } catch {
        // A browser without popovers draws the layer as a fixed element under the z-index above.
      }
    }
    raise()
    window.addEventListener(
      "toggle",
      (e) => {
        if (e.target !== layer && e.newState === "open") raise()
      },
      true
    )
    new MutationObserver((records) => {
      if (records.some((r) => r.target.localName === "dialog" && r.target.open)) raise()
    }).observe(root, { subtree: true, attributeFilter: ["open"] })

    const cursor = document.createElement("div")
    cursor.id = "recording-cursor"
    cursor.innerHTML = `<svg viewBox="0 0 26 26" width="26" height="26"><path d="M3 2 L3 21 L8 16.5 L11.5 24 L14.8 22.6 L11.4 15.2 L18 15.2 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`
    layer.appendChild(cursor)

    // The cursor survives page loads by remembering where it was.
    const place = (x, y) => {
      cursor.style.left = `${x - 3}px`
      cursor.style.top = `${y - 2}px`
      try {
        sessionStorage.setItem("recordingCursor", JSON.stringify([x, y]))
      } catch {
        // Storage can be unavailable on some pages; the cursor still draws.
      }
    }
    try {
      const saved = JSON.parse(sessionStorage.getItem("recordingCursor") || "null")
      if (saved) place(saved[0], saved[1])
      else place(640, 400)
    } catch {
      place(640, 400)
    }

    // A second click before the outline clears keeps the first click's saved outline, or the blue one
    // would be saved as the original and stay.
    const highlighted = new WeakMap()
    const highlight = (el) => {
      if (!el || el === document.body || el === root) return
      const current = highlighted.get(el)
      clearTimeout(current?.timer)
      const prev = current?.prev ?? [el.style.outline, el.style.outlineOffset]
      el.style.outline = "3px solid rgba(44,95,158,.9)"
      el.style.outlineOffset = "2px"
      const timer = setTimeout(() => {
        ;[el.style.outline, el.style.outlineOffset] = prev
        highlighted.delete(el)
      }, 700)
      highlighted.set(el, { prev, timer })
    }

    // Chromium sends a synthetic mousemove at (0, 0) on page load; ignore it so the cursor doesn't jump to the corner.
    window.addEventListener(
      "mousemove",
      (e) => {
        if (e.clientX || e.clientY) place(e.clientX, e.clientY)
      },
      true
    )
    window.addEventListener(
      "mousedown",
      (e) => {
        cursor.classList.add("pressed")
        highlight(
          e.target.closest?.(
            "button, a, input, select, textarea, label, summary, [role=button], [role=tab], [role=option], tr"
          ) || e.target
        )
        for (const kind of ["fill", "echo"]) {
          const ripple = document.createElement("div")
          ripple.className = `recording-ripple recording-ripple--${kind}`
          ripple.style.left = `${e.clientX}px`
          ripple.style.top = `${e.clientY}px`
          layer.appendChild(ripple)
          setTimeout(() => ripple.remove(), 800)
        }
      },
      true
    )
    window.addEventListener("mouseup", () => cursor.classList.remove("pressed"), true)
  }

  if (document.documentElement) start()
  else document.addEventListener("DOMContentLoaded", start)
})()
