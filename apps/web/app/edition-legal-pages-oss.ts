import { notFound } from 'next/navigation';
import type { WebEditionPages } from './edition-contract';

export const renderLegalPage: WebEditionPages['renderLegalPage'] = () => notFound();

export const renderRefundsPage: WebEditionPages['renderRefundsPage'] = () => notFound();
