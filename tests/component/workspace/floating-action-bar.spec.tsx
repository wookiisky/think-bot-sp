import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FloatingActionBar } from '../../../src/features/workspace/floating-action-bar';
import { installFloatingActionLayout } from '../../helpers/floating-action-layout';

/** 提供可滚动视口与明确的布局宿主。 */
const ActionBarFixture = ({ visible, visibleCenter = true }: { visible: boolean; visibleCenter?: boolean }) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={viewportRef} data-testid="viewport">
      <div data-testid="owner">
        <FloatingActionBar testId="actions" visible={visible} actionCount={3} buttonSizePx={20}
          ownerSelector="[data-testid='owner']" verticalWrapperClassName="vertical" horizontalWrapperClassName="horizontal"
          verticalPositionMode={visibleCenter ? 'visible-center' : 'owner-center'} scrollViewportRef={viewportRef}>
          <button>操作</button>
        </FloatingActionBar>
      </div>
    </div>
  );
};

let layout: ReturnType<typeof installFloatingActionLayout>;

beforeEach(() => { layout = installFloatingActionLayout(); });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('FloatingActionBar', () => {
  it('隐藏时挂载、滚动与窗口变化都不测量或注册尺寸观察', () => {
    const windowListener = vi.spyOn(window, 'addEventListener');
    const elementListener = vi.spyOn(HTMLElement.prototype, 'addEventListener');
    render(<ActionBarFixture visible={false} />);
    for (let index = 0; index < 20; index += 1) fireEvent.scroll(screen.getByTestId('viewport'));
    fireEvent.resize(window);
    act(() => { layout.notifyResize(); layout.flushFrame(); });

    expect(layout.rectRead).toHaveBeenCalledTimes(0);
    expect(layout.heightRead).toHaveBeenCalledTimes(0);
    expect(layout.observe).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expect(windowListener.mock.calls.filter(([event]) => event === 'resize')).toHaveLength(0);
    expect(elementListener.mock.calls.filter(([event], index) =>
      event === 'scroll' && elementListener.mock.contexts[index] === screen.getByTestId('viewport'),
    )).toHaveLength(0);
  });

  it('同一帧的连续滚动只测量一次，位置使用最新视口', () => {
    render(<ActionBarFixture visible />);
    expect(screen.getByTestId('actions')).toHaveStyle({ top: '200px' });
    layout.rectRead.mockClear();
    layout.geometry.ownerTop = -250;
    for (let index = 0; index < 20; index += 1) fireEvent.scroll(screen.getByTestId('viewport'));
    expect(layout.rectRead).toHaveBeenCalledTimes(0);
    act(() => layout.flushFrame());

    expect(layout.rectRead).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('actions')).toHaveStyle({ top: '350px' });
  });

  it.each(['hide', 'unmount'])('%s 取消待执行帧并清理滚动、窗口与尺寸观察', (action) => {
    const { rerender, unmount } = render(<ActionBarFixture visible />);
    fireEvent.scroll(screen.getByTestId('viewport'));
    expect(layout.frames.size).toBe(1);
    const viewport = screen.getByTestId('viewport');
    if (action === 'hide') rerender(<ActionBarFixture visible={false} />);
    else unmount();
    layout.rectRead.mockClear();
    layout.heightRead.mockClear();
    fireEvent.scroll(viewport);
    fireEvent.resize(window);
    act(() => { layout.notifyResize(); layout.flushFrame(); });

    expect(layout.frames.size).toBe(0);
    expect(layout.observers.size).toBe(0);
    expect(layout.rectRead).not.toHaveBeenCalled();
    expect(layout.heightRead).not.toHaveBeenCalled();
  });

  it('再次显示时重新计算短消息方向和长消息可视中心', () => {
    const { rerender } = render(<ActionBarFixture visible />);
    expect(screen.getByTestId('actions')).toHaveStyle({ top: '200px' });
    rerender(<ActionBarFixture visible={false} />);
    layout.geometry.ownerHeight = 32;
    rerender(<ActionBarFixture visible />);
    expect(screen.getByTestId('actions')).toHaveAttribute('data-action-orientation', 'horizontal');
    expect(screen.getByTestId('actions').style.top).toBe('');

    rerender(<ActionBarFixture visible={false} />);
    layout.geometry.ownerHeight = 600;
    layout.geometry.ownerTop = -250;
    rerender(<ActionBarFixture visible />);
    expect(screen.getByTestId('actions')).toHaveAttribute('data-action-orientation', 'vertical');
    expect(screen.getByTestId('actions')).toHaveStyle({ top: '350px' });
  });

  it('没有 ResizeObserver 时仍能在窗口变化后更新方向', () => {
    vi.stubGlobal('ResizeObserver', undefined);
    render(<ActionBarFixture visible visibleCenter={false} />);
    layout.geometry.ownerHeight = 32;
    fireEvent.resize(window);
    act(() => layout.flushFrame());
    expect(screen.getByTestId('actions')).toHaveAttribute('data-action-orientation', 'horizontal');
    expect(layout.rectRead).not.toHaveBeenCalled();
  });

  it('可见时尺寸观察能从横排切换到竖排并计算可视中心', () => {
    layout.geometry.ownerHeight = 32;
    render(<ActionBarFixture visible />);
    expect(screen.getByTestId('actions')).toHaveAttribute('data-action-orientation', 'horizontal');
    layout.geometry.ownerHeight = 600;
    act(() => { layout.notifyResize(); layout.flushFrame(); });
    expect(screen.getByTestId('actions')).toHaveAttribute('data-action-orientation', 'vertical');
    expect(screen.getByTestId('actions')).toHaveStyle({ top: '200px' });
  });
});
