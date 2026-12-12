export interface AnnotationPoint {
  x: number
  y: number
}

export interface AnnotationStroke {
  color: string
  width: number
  points: AnnotationPoint[]
}

export type AnnotationAction =
  | { type: 'add', stroke: AnnotationStroke }
  | { type: 'undo' }
  | { type: 'clear' }

export function annotationStrokesReducer(
  state: readonly AnnotationStroke[],
  action: AnnotationAction,
): AnnotationStroke[] {
  switch (action.type) {
    case 'add':
      return [...state, action.stroke]
    case 'undo':
      return state.slice(0, -1)
    case 'clear':
      return []
  }
}
