// @vitest-environment jsdom
// The transcript went blank for as long as a far jump's rows took to draw,
// because the native view moved first. Installed library code, only the native
// host is substituted, so this shows the order of calls and not native paint.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const ROW = 20; const VIEW = 200;
const moves = vi.hoisted(() => [] as Array<{ y: number; animated: boolean; drawn: number[] }>);
const native = vi.hoisted(() => ({ tall: false, props: {} as Record<string, ((event: unknown) => void) | undefined> }));
vi.mock('../../node_modules/@shopify/flash-list/dist/native/config/PlatformHelper', async original => {
  const { PlatformConfig } = await original<{ PlatformConfig: Record<string, unknown> }>();
  return { PlatformConfig: { ...PlatformConfig, supportsOffsetCorrection: true } };
});
vi.mock('react-native', async () => {
  const React = await import('react');
  const Host = React.forwardRef(function Host(props: { children?: React.ReactNode; index?: number; onScroll?: unknown }, ref) {
    if (props.onScroll) native.props = props as never;
    React.useImperativeHandle(ref, () => ({
      measureLayout: (_relative: unknown, receive: (...values: number[]) => void) => receive(0, 0, 400, props.index === undefined ? 200 : native.tall && props.index >= 200 ? 30 : 20),
      scrollTo: ({ y, animated }: { y: number; animated: boolean }) => {
        moves.push({ y, animated, drawn: [...document.querySelectorAll('[data-row]')].map(row => Number(row.getAttribute('data-row'))).sort((a, b) => a - b) });
      },
      getNativeScrollRef: () => null,
    }), [props.index]);
    return <div>{props.children}</div>;
  });
  return { View: Host, ScrollView: Host, RefreshControl: Host, I18nManager: { isRTL: false },
    PixelRatio: { getPixelSizeForLayoutSize: (value: number) => value, roundToNearestPixel: (value: number) => value },
    Animated: { View: Host, ScrollView: Host, Value: class {}, createAnimatedComponent: (component: unknown) => component } };
});
import { RecyclerView } from '../../node_modules/@shopify/flash-list/dist/recyclerview/RecyclerView';
import type { FlashListRef } from '@shopify/flash-list';

type Row = { id: string };
const rows: Row[] = Array.from({ length: 400 }, (_, index) => ({ id: `row-${index}` }));
let root: ReturnType<typeof createRoot>; let list: React.RefObject<FlashListRef<Row> | null>;
const jump = (offset: number, animated = false) => list.current!.scrollToOffset({ offset, animated, skipFirstItemOffset: true });
const sample = (y: number) => native.props.onScroll!({ nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 400, height: 8_000 }, layoutMeasurement: { width: 400, height: VIEW } } });
const believed = () => (list.current as unknown as { getAbsoluteLastScrollOffset(): number }).getAbsoluteLastScrollOffset();
const shown = (offset: number) => Array.from({ length: VIEW / ROW }, (_, index) => offset / ROW + index);

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.useFakeTimers();
  list = React.createRef(); root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<RecyclerView ref={list as never} data={rows} keyExtractor={(row: Row) => row.id} drawDistance={100}
    renderItem={({ index }: { index: number }) => <span data-row={index} />} />));
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  moves.length = 0;
});
afterEach(async () => { native.tall = false; await act(async () => root.unmount()); document.body.innerHTML = ''; vi.useRealTimers(); vi.unstubAllGlobals(); });

it('draws the rows of a far jump before the view moves there', async () => {
  await act(async () => { jump(6_000); });
  expect(moves.map(move => move.y)).toEqual([6_000]);
  expect(moves[0]!.drawn).toEqual(expect.arrayContaining(shown(6_000)));
});

it('moves onto rows that are already drawn without waiting', async () => {
  await act(async () => { jump(40); expect(moves.map(move => move.y)).toEqual([40]); });
  expect(moves).toHaveLength(1);
});

it('lets only the last of several far jumps move the view', async () => {
  await act(async () => { jump(6_000); jump(3_000); });
  expect(moves.map(move => move.y)).toEqual([3_000]);
  expect(moves[0]!.drawn).toEqual(expect.arrayContaining(shown(3_000)));
  // A near move after a far one that still waits.
  moves.length = 0;
  await act(async () => { jump(7_000); jump(3_020); });
  expect(moves.map(move => move.y)).toEqual([3_020]);
});

it('waits for rows that an earlier jump has asked for but not drawn yet', async () => {
  await act(async () => { jump(6_000); jump(6_040); expect(moves).toEqual([]); });
  expect(moves.map(move => move.y)).toEqual([6_040]);
  expect(moves[0]!.drawn).toEqual(expect.arrayContaining(shown(6_040)));
});

it('waits when the same place is asked for twice', async () => {
  await act(async () => { jump(6_000); jump(6_000); jump(6_004); expect(moves).toEqual([]); });
  expect(moves.map(move => move.y)).toEqual([6_004]);
  expect(moves[0]!.drawn).toEqual(expect.arrayContaining(shown(6_000)));
});

it('lands where the list puts the rows once they are measured', async () => {
  // Rows from 200 on are taller than the list estimates, so the row at the target moves down while it is drawn.
  native.tall = true;
  await act(async () => { jump(6_000); });
  expect(moves).toHaveLength(1);
  expect(moves[0]!.y).toBeGreaterThan(6_000);
  expect(moves[0]!.y).toBe(believed());
  expect(moves[0]!.drawn).toEqual(expect.arrayContaining([300, 301, 302, 303, 304, 305]));
  const top = (list.current as unknown as { getLayout(index: number): { y: number } }).getLayout(300).y;
  expect(moves[0]!.y).toBe(top);
});

it('is not disturbed by an event from the place it leaves', async () => {
  await act(async () => { jump(6_000); sample(10); });
  expect(moves.map(move => move.y)).toEqual([6_000]);
  expect(moves[0]!.drawn).toEqual(expect.arrayContaining(shown(6_000)));
  expect(believed()).toBe(6_000);
});

it('keeps its target when the pause after a data correction ends while it waits', async () => {
  const render = (data: Row[]) => root.render(<RecyclerView ref={list as never} data={data} keyExtractor={(row: Row) => row.id} drawDistance={100}
    renderItem={({ index }: { index: number }) => <span data-row={index} />} />);
  await act(async () => { jump(800); }); moves.length = 0;
  await act(async () => { render([...Array.from({ length: 20 }, (_, index) => ({ id: `older-${index}` })), ...rows]); });
  await act(async () => { await vi.advanceTimersByTimeAsync(60); }); moves.length = 0;
  await act(async () => { jump(6_000); vi.advanceTimersByTime(60); sample(800); });
  expect(moves.map(move => move.y)).toEqual([6_000]);
});

it('is withdrawn by a finger, and the rows under it stay drawn', async () => {
  await act(async () => { jump(6_000); native.props.onScrollBeginDrag!({ nativeEvent: {} }); sample(10); });
  expect(moves).toEqual([]);
  expect(believed()).toBe(10);
  expect([...document.querySelectorAll('[data-row]')].map(row => Number(row.getAttribute('data-row')))).toEqual(expect.arrayContaining(shown(0)));
});

it('leaves an animated scroll to the native view', async () => {
  await act(async () => { jump(6_000, true); expect(moves).toHaveLength(1); });
  expect(moves[0]!.animated).toBe(true);
});
