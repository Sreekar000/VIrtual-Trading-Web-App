import { lazy, Suspense } from 'react';
import MlAnalysis from './MlAnalysis';

const DirectionAnalysis = lazy(() => import('./DirectionAnalysis'));

export default function MlModes({ experimentalDirection, ...props }) {
    return <div className="space-y-4">
        <div className="space-y-1">
            <h2 className="text-xl font-bold">Trade Outcome Analysis</h2>
            <p className="text-sm text-foreground/70">Explore the results of models trained from your saved backtests.</p>
        </div>
        <MlAnalysis {...props} />
        {experimentalDirection && <Suspense fallback={<p role="status">Loading the direction experiment…</p>}>
            <DirectionAnalysis symbol={props.symbol} />
        </Suspense>}
    </div>;
}
