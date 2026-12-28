'use client';

import dynamic from 'next/dynamic';
import type { Model3dViewerProps } from './model-3d-viewer';

export function Model3dViewerLoading() {
  return (
    <div
      role="status"
      style={{
        minHeight: 360,
        aspectRatio: '16 / 10',
        display: 'grid',
        placeItems: 'center',
        border: '1px solid var(--line)',
        borderRadius: 8,
        background: 'var(--surface-code)',
        color: 'var(--subtle)',
        fontSize: 14,
      }}
    >
      Loading 3D viewer…
    </div>
  );
}

export const LazyModel3dViewer = dynamic<Model3dViewerProps>(
  () => import('./model-3d-viewer').then((mod) => mod.Model3dViewer),
  { ssr: false, loading: Model3dViewerLoading },
);
