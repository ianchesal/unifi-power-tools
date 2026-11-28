import { act, renderHook } from '@testing-library/react';
import { useLatest } from '@/lib/useLatest';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test('a slow superseded load never overwrites the newer result', async () => {
  const first = deferred<string>();
  const second = deferred<string>();
  const { result, rerender } = renderHook(({ q }) => useLatest(() => (q === 'a' ? first.promise : second.promise), [q]), {
    initialProps: { q: 'a' },
  });
  rerender({ q: 'b' });
  await act(async () => second.resolve('B'));
  await act(async () => first.resolve('A'));
  expect(result.current.data).toBe('B');
  expect(result.current.loading).toBe(false);
});

test('a failed load reports the error message', async () => {
  const { result } = renderHook(() => useLatest(() => Promise.reject(new Error('boom')), []));
  await act(async () => {});
  expect(result.current.error).toBe('boom');
});
