import { useState } from 'react';
import { buttonClass, primaryClass } from '../intelligence/shared';
import DirectionAnalysis from './DirectionAnalysis';
import MlAnalysis from './MlAnalysis';

export default function MlModes(props) {
    const [mode, setMode] = useState('direction');
    const [advanced, setAdvanced] = useState(false);
    return <div className="space-y-4">
        <nav aria-label="ML analysis modes" className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={mode === 'direction'} className={mode === 'direction' ? primaryClass : buttonClass}
                onClick={() => setMode('direction')}>Stock Direction Analysis</button>
            <button type="button" aria-pressed={mode === 'trade'} className={mode === 'trade' ? primaryClass : buttonClass}
                onClick={() => { setAdvanced(true); setMode('trade'); }}>Trade Outcome Analysis</button>
        </nav>
        <div hidden={mode !== 'direction'}><DirectionAnalysis symbol={props.symbol} /></div>
        {advanced && <div hidden={mode !== 'trade'}><MlAnalysis {...props} /></div>}
    </div>;
}
