// Defer ResizeObserver callbacks to the next animation frame so React Flow and
// CodeMirror never re-enter layout during the same frame and trigger Chromium's
// "ResizeObserver loop completed with undelivered notifications." error.
if (typeof window !== 'undefined' && typeof window.ResizeObserver !== 'undefined') {
  const NativeResizeObserver = window.ResizeObserver;
  class SafeResizeObserver extends NativeResizeObserver {
    private pendingRaf: number | null = null;
    private disconnected = false;

    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        if (this.pendingRaf !== null) {
          window.cancelAnimationFrame(this.pendingRaf);
        }
        this.pendingRaf = window.requestAnimationFrame(() => {
          this.pendingRaf = null;
          if (!this.disconnected) {
            callback(entries, observer);
          }
        });
      });
    }

    override disconnect() {
      this.disconnected = true;
      if (this.pendingRaf !== null) {
        window.cancelAnimationFrame(this.pendingRaf);
        this.pendingRaf = null;
      }
      super.disconnect();
    }
  }
  window.ResizeObserver = SafeResizeObserver;
}
