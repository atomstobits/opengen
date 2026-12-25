'use client';

import dynamic from 'next/dynamic';
import type { Model3dViewerProps } from './model-3d-viewer';
import styles from './model-3d-viewer.module.css';

export const LazyModel3dViewer = dynamic<Model3dViewerProps>(
  () => import('./model-3d-viewer').then((mod) => mod.Model3dViewer),
  {
    ssr: false,
    loading: () => (
      <div className={styles.skeleton} role="status">
        Loading 3D viewer…
      </div>
    ),
  },
);
