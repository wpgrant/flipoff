let toastEl = null;
let hideTimer = null;

/** Show a short-lived status message at the bottom of the screen. */
export function showToast(message) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    document.body.appendChild(toastEl);
  }

  toastEl.textContent = message;
  toastEl.classList.add('visible');

  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    toastEl.classList.remove('visible');
  }, 1200);
}
