'use strict'
// A thin light runs around the button that is working: the button you just tapped, for as long as it is disabled.
;(function () {
  const mark = (b) => {
    b.dataset.tapped = '1'
    setTimeout(() => {
      if (!b.disabled) delete b.dataset.tapped
    }, 1500)
  }
  document.addEventListener(
    'click',
    (e) => {
      const b = e.target.closest && e.target.closest('button')
      if (b) mark(b)
    },
    true,
  )
  new MutationObserver((list) => {
    for (const m of list) {
      const b = m.target
      if (!(b instanceof HTMLButtonElement)) continue
      if (b.disabled && b.dataset.tapped) b.classList.add('loading')
      else if (!b.disabled) {
        b.classList.remove('loading')
        delete b.dataset.tapped
      }
    }
  }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['disabled'] })
})()
