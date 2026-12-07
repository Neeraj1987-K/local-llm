export type EvaluationResult = {
  retrievedFiles: string[];
  relevantFiles: string[];
  answerCorrect?: boolean;
};

export function recallAtK(result: EvaluationResult, k: number): number {
  const relevantFiles = [...new Set(result.relevantFiles)];
  if (!relevantFiles.length) return 0;
  const found = new Set(result.retrievedFiles.slice(0, k));
  return relevantFiles.filter((file) => found.has(file)).length / relevantFiles.length;
}

export function summarizeEvaluation(results: EvaluationResult[], k: number) {
  if (!results.length) throw new Error("Cannot evaluate an empty question set.");
  const judged = results.filter((result) => result.answerCorrect !== undefined);
  return {
    questions: results.length,
    recallAtK: results.reduce((sum, result) => sum + recallAtK(result, k), 0) / results.length,
    judgedAnswers: judged.length,
    answerAccuracy: judged.length
      ? judged.filter((result) => result.answerCorrect).length / judged.length
      : null,
  };
}
