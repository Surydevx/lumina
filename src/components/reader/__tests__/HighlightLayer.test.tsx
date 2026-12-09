import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { HighlightLayer } from '@/components/reader/HighlightLayer';
import { resetLuminaDbForTests } from '@/lib/db/dexie';
import { useAnnotationsStore } from '@/store/useAnnotationsStore';
import {
  HIGHLIGHT_SWATCHES,
  LOCAL_DEMO_DOC_ID,
  LOCAL_DEMO_USER_ID,
} from '@/types/domain';

describe('Milestone 3 (b) — Anti-Merge Highlight Isolation Proof (Anti-Moon+ Bug)', () => {
  afterEach(async () => {
    act(() => {
      useAnnotationsStore.getState().clear();
    });
    await resetLuminaDbForTests();
  });

  it('keeps two ADJACENT touching highlights on the same line completely separate with distinct UUIDs, colors, and deletion', () => {
    const store = useAnnotationsStore.getState();

    const leftWord = store.createAnnotation({
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 1,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[0].hex,
      quoteText: 'Local-first',
      payload: {
        kind: 'highlight',
        rects: [{ x: 0.1, y: 0.25, width: 0.2, height: 0.025 }],
      },
    });

    const rightWord = store.createAnnotation({
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 1,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[2].hex,
      quoteText: 'architecture',
      payload: {
        kind: 'highlight',
        rects: [{ x: 0.3, y: 0.25, width: 0.25, height: 0.025 }],
      },
    });

    expect(leftWord.id).not.toBe(rightWord.id);

    const onSelect = vi.fn();
    const { container, rerender } = render(
      <HighlightLayer
        pageNumber={1}
        themeMode="dark"
        selectedAnnotationId={null}
        interactive={true}
        onSelectAnnotation={onSelect}
      />,
    );

    expect(container.querySelectorAll('[data-annotation-id]')).toHaveLength(2);
    expect(
      container.querySelector(`[data-annotation-id="${leftWord.id}"]`),
    ).toHaveAttribute('data-annotation-color', '#fde047');
    expect(
      container.querySelector(`[data-annotation-id="${rightWord.id}"]`),
    ).toHaveAttribute('data-annotation-color', '#38bdf8');

    const rectB = container.querySelector(
      `[data-highlight-rect="${rightWord.id}"]`,
    );
    expect(rectB).not.toBeNull();
    fireEvent.click(rectB!);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(rightWord.id);

    act(() => {
      useAnnotationsStore
        .getState()
        .updateAnnotation(leftWord.id, { color: HIGHLIGHT_SWATCHES[1].hex });
    });

    rerender(
      <HighlightLayer
        pageNumber={1}
        themeMode="dark"
        selectedAnnotationId={leftWord.id}
        interactive={true}
        onSelectAnnotation={onSelect}
      />,
    );

    expect(
      container.querySelector(`[data-annotation-id="${leftWord.id}"]`),
    ).toHaveAttribute('data-annotation-color', '#4ade80');
    expect(
      container.querySelector(`[data-annotation-id="${rightWord.id}"]`),
    ).toHaveAttribute('data-annotation-color', '#38bdf8');

    act(() => {
      useAnnotationsStore.getState().softDeleteAnnotation(leftWord.id);
    });

    rerender(
      <HighlightLayer
        pageNumber={1}
        themeMode="dark"
        selectedAnnotationId={null}
        interactive={true}
        onSelectAnnotation={onSelect}
      />,
    );

    expect(container.querySelectorAll('[data-annotation-id]')).toHaveLength(1);
    expect(
      container.querySelector(`[data-annotation-id="${leftWord.id}"]`),
    ).toBeNull();
    expect(
      container.querySelector(`[data-annotation-id="${rightWord.id}"]`),
    ).toHaveAttribute('data-annotation-color', '#38bdf8');
  });

  it('keeps two COMPLETELY OVERLAPPING highlights on the exact same coordinates isolated with independent deletion', () => {
    const store = useAnnotationsStore.getState();
    const identicalBox = [{ x: 0.12, y: 0.42, width: 0.72, height: 0.028 }];

    const first = store.createAnnotation({
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 2,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[0].hex,
      quoteText: 'Every annotation receives its own immutable UUID',
      payload: { kind: 'highlight', rects: identicalBox },
    });

    const second = store.createAnnotation({
      documentId: LOCAL_DEMO_DOC_ID,
      userId: LOCAL_DEMO_USER_ID,
      pageNumber: 2,
      type: 'highlight',
      color: HIGHLIGHT_SWATCHES[4].hex,
      quoteText: 'Every annotation receives its own immutable UUID',
      payload: { kind: 'highlight', rects: identicalBox },
    });

    expect(first.id).not.toBe(second.id);

    const { container, rerender } = render(
      <HighlightLayer
        pageNumber={2}
        themeMode="light"
        selectedAnnotationId={null}
        interactive={true}
        onSelectAnnotation={vi.fn()}
      />,
    );

    expect(container.querySelectorAll('[data-annotation-id]')).toHaveLength(2);

    act(() => {
      useAnnotationsStore.getState().softDeleteAnnotation(second.id);
    });

    rerender(
      <HighlightLayer
        pageNumber={2}
        themeMode="light"
        selectedAnnotationId={null}
        interactive={true}
        onSelectAnnotation={vi.fn()}
      />,
    );

    const remaining = container.querySelectorAll('[data-annotation-id]');
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toHaveAttribute('data-annotation-id', first.id);
    expect(remaining[0]).toHaveAttribute('data-annotation-color', '#fde047');
  });
});