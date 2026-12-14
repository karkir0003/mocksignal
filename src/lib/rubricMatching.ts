import type { InterviewType, PublicScorecard, RubricCriterion } from '../types';

export type TrackSummary = Pick<InterviewType, 'id' | 'name'>;
export type TrackCriterionFields = Pick<
  RubricCriterion,
  'interview_type_id' | 'criterion_key' | 'label' | 'scale_descriptions'
>;

/**
 * Resolves the active interview type ID matching a scorecard's track ID or name.
 */
export function resolveTrackId(
  interviewTypes: TrackSummary[],
  scorecard: Pick<PublicScorecard, 'interview_type_id' | 'interview_type_name'>
): string | undefined {
  const normalizedTrackName = scorecard.interview_type_name?.trim().toLowerCase();
  const matchedType =
    (scorecard.interview_type_id
      ? interviewTypes.find((t) => t.id === scorecard.interview_type_id)
      : undefined) ||
    (normalizedTrackName
      ? interviewTypes.find(
          (t) => typeof t.name === 'string' && t.name.trim().toLowerCase() === normalizedTrackName
        )
      : undefined);

  return scorecard.interview_type_id || matchedType?.id;
}

/**
 * Resolves the active rubric criteria map scoped to the scorecard's interview track.
 * Multiple tracks share criterion keys (e.g. `optimality`, `communication`, `complexity`,
 * `product_system`), so we must filter by `interview_type_id` rather than letting later
 * rows from other tracks overwrite the evaluated track's updated verbiage.
 */
export function resolveTrackCriteriaMap<TCriterion extends TrackCriterionFields = TrackCriterionFields>(
  criteria: TCriterion[],
  interviewTypes: TrackSummary[],
  scorecard: Pick<PublicScorecard, 'interview_type_id' | 'interview_type_name'>
): Record<string, TCriterion> {
  const resolvedTypeId = resolveTrackId(interviewTypes, scorecard);
  const scopedCriteria = resolvedTypeId
    ? criteria.filter((c) => c.interview_type_id === resolvedTypeId)
    : criteria;

  const map: Record<string, TCriterion> = {};
  for (const c of scopedCriteria) {
    map[c.criterion_key] = c;
  }
  return map;
}
