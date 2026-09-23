import { vi } from 'vitest';

/** 安装可控布局、尺寸观察与动画帧，统计真实组件触发的测量。 */
export const installFloatingActionLayout = () => {
  const geometry = { ownerTop: -100, ownerHeight: 600, viewportTop: 0, viewportHeight: 200 };
  const observers = new Set<() => void>();
  const frames = new Map<number, (timestamp: number) => void>();
  let nextFrameId = 0;
  const heightRead = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === 'owner' ? geometry.ownerHeight : geometry.viewportHeight;
  });
  const rectRead = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const isOwner = this.dataset.testid === 'owner';
    const top = isOwner ? geometry.ownerTop : geometry.viewportTop;
    const height = isOwner ? geometry.ownerHeight : geometry.viewportHeight;
    return { top, bottom: top + height, height, left: 0, right: 300, width: 300, x: 0, y: top, toJSON: () => ({}) };
  });
  const observe = vi.fn();
  const disconnect = vi.fn();
  /** 控制尺寸变化通知，并记录已连接的观察者。 */
  class LayoutResizeObserver {
    /** 此实例连接后触发的通知。 */
    private readonly notify: () => void;

    /** 保存尺寸通知，直到 observe 才连接。 */
    constructor(notify: () => void) {
      this.notify = notify;
    }

    /** 记录被观察元素，并开始接收通知。 */
    observe(element: Element) {
      observe(element);
      observers.add(this.notify);
    }

    /** 停止本实例接收尺寸通知。 */
    disconnect() {
      disconnect();
      observers.delete(this.notify);
    }
  }
  vi.stubGlobal('ResizeObserver', LayoutResizeObserver);
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: (timestamp: number) => void) => {
    frames.set(++nextFrameId, callback);
    return nextFrameId;
  }));
  vi.stubGlobal('cancelAnimationFrame', vi.fn((frameId: number) => frames.delete(frameId)));

  return {
    geometry, heightRead, rectRead, observe, disconnect, observers, frames,
    notifyResize: () => [...observers].forEach((notify) => notify()),
    flushFrame: () => {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(0));
    },
  };
};
