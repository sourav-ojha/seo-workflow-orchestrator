export interface ToolAdapter<TRequest, TResult> {
  run(request: TRequest): Promise<TResult>;
}
