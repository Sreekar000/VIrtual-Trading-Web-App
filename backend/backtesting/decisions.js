function createDecisionEvaluator({ config, strategy, rule, evaluateRule, getTechnicalFeatures }) {
    let previousLevel = null;
    return candles => {
        const features = getTechnicalFeatures(candles);
        const recent = candles.at(-1);
        const output = strategy?.(candles);
        const ruleResult = rule ? evaluateRule(rule, features).results[0] : null;
        let strategyReady = output?.dataStatus === 'VALID';
        let strategySignal = output?.signal ?? 'HOLD';
        let referenceLevel = null;
        const levelsOnly = config.strategyId === 'fibonacci-retracement' && config.fibonacciTriggerPercent === null;
        if (config.fibonacciTriggerPercent !== null) {
            // Use the level established at the preceding close. An unresolved swing has no single level.
            referenceLevel = previousLevel;
            previousLevel = output?.values.direction === 'UNRESOLVED' ? null
                : output?.values.levels?.[`${config.fibonacciTriggerPercent}%`] ?? null;
            strategyReady = strategyReady && referenceLevel !== null;
            const previousClose = candles.at(-2)?.close;
            if (strategyReady && previousClose <= referenceLevel && recent.close > referenceLevel) strategySignal = 'BUY';
            if (strategyReady && previousClose >= referenceLevel && recent.close < referenceLevel) strategySignal = 'SELL';
        }
        if (config.includePotentialSignals && strategySignal.startsWith('POTENTIAL_')) {
            strategySignal = strategySignal.slice('POTENTIAL_'.length);
        }

        const ruleReady = !ruleResult || !['MISSING_DATA', 'DISABLED'].includes(ruleResult.overallResult);
        const ruleSignal = ruleResult?.action ?? 'HOLD';
        const strategyBuys = strategyReady && strategySignal === 'BUY';
        const strategySells = strategyReady && strategySignal === 'SELL';
        const effectiveStrategy = output && !(rule && levelsOnly);
        const buy = (effectiveStrategy ? strategyBuys : Boolean(rule)) && (!rule || ruleSignal === 'BUY');
        const sell = strategySells || ruleSignal === 'SELL';
        return {
            ready: (!effectiveStrategy || strategyReady) && ruleReady,
            signal: sell ? 'SELL' : buy ? 'BUY' : 'HOLD',
            featurePhase: 'SESSION_CLOSE',
            market: { date: recent.date, open: recent.open, high: recent.high, low: recent.low, close: recent.close, volume: recent.volume },
            features: features.current,
            previousFeatures: features.previous,
            strategyValues: output?.values ?? null,
            strategySignal: output?.signal ?? null,
            interpretedStrategySignal: output ? strategySignal : null,
            fibonacciReferenceLevel: referenceLevel,
            ruleResult
        };
    };
}

module.exports = { createDecisionEvaluator };
