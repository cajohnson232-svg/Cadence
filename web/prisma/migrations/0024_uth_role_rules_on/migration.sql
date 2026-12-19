-- 17 Dec 2026: the UT Houston rotation roles' rules that 0023 saved switched off, waiting on a feature, now switched on
-- with the rule kinds built for them:
--   * site_by_days       first at one institution for a share of the interval's calendar days, then at the other
--                        (50/50, 75% LBJ then MHH, 25% MHH then LBJ)
--   * interval_days_off  days off counted from the start or end of the interval (EMS1: first 6; EMS4: last 8 but the very
--                        last day; Trauma roles: the first or second half)
--   * rotation_boundary  the day before the role's interval begins / the day after it ends, held when the neighbouring
--                        interval is generated (no swing or night, hard; no evening, strong; nothing, moderate; or no shift
--                        at all, hard)
--   * share_of_shifts    at least 80% of P1 MHH PEM's shifts are Peds shifts (replaces 0023's fixed "16 of 20 shifts", so it
--                        still holds when someone's hours are pro-rated)
-- Cade's wording (originalText), level, weight and priority stay as 0023 set them (strong = priority 1, weight 10;
-- moderate = priority 2, weight 5, like the group's other preferences). Each rule changes only while it is still the
-- switched-off note 0023 made, so a rule someone has since edited is left alone. 47 rules, and the Peds share.

UPDATE "Rule" r
SET "template" = v.template, "params" = v.params::jsonb, "enabled" = true, "updatedAt" = now(),
    "notes" = 'Switched on 17 Dec 2026 with the rule kind built for it (was waiting on a Cadence feature).'
FROM (VALUES
  ('uth_role_p1_lbj_mhh_wait1', 'site_by_days', '{"first_institution_id": "cmwjx6z09000n01p1gn2iywjq", "first_pct": 50, "then_institution_id": "cmwjx6iii000m01p165ojy082"}'),
  ('uth_role_p1_mhh_lbj_wait1', 'site_by_days', '{"first_institution_id": "cmwjx6iii000m01p165ojy082", "first_pct": 50, "then_institution_id": "cmwjx6z09000n01p1gn2iywjq"}'),
  ('uth_role_p2_lbj3_mhh1_wait1', 'site_by_days', '{"first_institution_id": "cmwjx6z09000n01p1gn2iywjq", "first_pct": 75, "then_institution_id": "cmwjx6iii000m01p165ojy082"}'),
  ('uth_role_p2_mhh1_lbj3_wait1', 'site_by_days', '{"first_institution_id": "cmwjx6iii000m01p165ojy082", "first_pct": 25, "then_institution_id": "cmwjx6z09000n01p1gn2iywjq"}'),
  ('uth_role_cp3_mhh_lbj_wait1', 'site_by_days', '{"first_institution_id": "cmwjx6iii000m01p165ojy082", "first_pct": 50, "then_institution_id": "cmwjx6z09000n01p1gn2iywjq"}'),
  ('uth_role_cp3_lbj_mhh_wait1', 'site_by_days', '{"first_institution_id": "cmwjx6z09000n01p1gn2iywjq", "first_pct": 50, "then_institution_id": "cmwjx6iii000m01p165ojy082"}'),
  ('uth_role_p3_mhh_lbj_wait1', 'site_by_days', '{"first_institution_id": "cmwjx6iii000m01p165ojy082", "first_pct": 50, "then_institution_id": "cmwjx6z09000n01p1gn2iywjq"}'),
  ('uth_role_p3_lbj_mhh_wait1', 'site_by_days', '{"first_institution_id": "cmwjx6z09000n01p1gn2iywjq", "first_pct": 50, "then_institution_id": "cmwjx6iii000m01p165ojy082"}'),
  ('uth_role_p1_mhh_ems1_wait1', 'interval_days_off', '{"part": "first", "days": 6}'),
  ('uth_role_p1_mhh_ems1_wait2', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p1_mhh_ems4_wait1', 'interval_days_off', '{"part": "last", "days": 8, "except_last_day": true}'),
  ('uth_role_p2_trauma_mhh_wait1', 'interval_days_off', '{"part": "first", "pct": 50}'),
  ('uth_role_p2_mhh_trauma_wait1', 'interval_days_off', '{"part": "last", "pct": 50}'),
  ('uth_role_p1_ortho_v_wait1', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwk28sun002d01p1rpa89mkl", "cmwjx5zuu000f01p1xonul7m8"]}'),
  ('uth_role_p1_ortho_v_wait2', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwjx5zuu000e01p15zwxs56g"]}'),
  ('uth_role_p1_ortho_v_wait3', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p1_anes_ob_wait1', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwk28sun002d01p1rpa89mkl", "cmwjx5zuu000f01p1xonul7m8"]}'),
  ('uth_role_p1_anes_ob_wait2', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwjx5zuu000e01p15zwxs56g"]}'),
  ('uth_role_p1_anes_ob_wait3', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p2_elective_wait1', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwk28sun002d01p1rpa89mkl", "cmwjx5zuu000f01p1xonul7m8"]}'),
  ('uth_role_p2_elective_wait2', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwjx5zuu000e01p15zwxs56g"]}'),
  ('uth_role_p2_tch_v_wait1', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwk28sun002d01p1rpa89mkl", "cmwjx5zuu000f01p1xonul7m8"]}'),
  ('uth_role_p2_tch_v_wait2', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwjx5zuu000e01p15zwxs56g"]}'),
  ('uth_role_p2_tch_v_wait3', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p2_mhsw_v_wait1', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwk28sun002d01p1rpa89mkl", "cmwjx5zuu000f01p1xonul7m8"]}'),
  ('uth_role_p2_mhsw_v_wait2', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwjx5zuu000e01p15zwxs56g"]}'),
  ('uth_role_p2_mhsw_v_wait3', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p3_elective_v_wait1', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwk28sun002d01p1rpa89mkl", "cmwjx5zuu000f01p1xonul7m8"]}'),
  ('uth_role_p3_elective_v_wait2', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwjx5zuu000e01p15zwxs56g"]}'),
  ('uth_role_p3_elective_v_wait3', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p3_mhsw_wait1', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwk28sun002d01p1rpa89mkl", "cmwjx5zuu000f01p1xonul7m8"]}'),
  ('uth_role_p3_mhsw_wait2', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwjx5zuu000e01p15zwxs56g"]}'),
  ('uth_role_p3_mhsw_wait3', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p3_mhmc_v_wait1', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwk28sun002d01p1rpa89mkl", "cmwjx5zuu000f01p1xonul7m8"]}'),
  ('uth_role_p3_mhmc_v_wait2', 'rotation_boundary', '{"when": "day_before_start", "category_ids": ["cmwjx5zuu000e01p15zwxs56g"]}'),
  ('uth_role_p3_mhmc_v_wait3', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p2_mhsw_v_wait4', 'rotation_boundary', '{"when": "day_after_end"}'),
  ('uth_role_p3_mhsw_wait4', 'rotation_boundary', '{"when": "day_after_end"}'),
  ('uth_role_p3_mhmc_v_wait4', 'rotation_boundary', '{"when": "day_after_end"}'),
  ('uth_role_p1_micu_wait1', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p1_micu_wait2', 'rotation_boundary', '{"when": "day_after_end"}'),
  ('uth_role_p2_sticu_wait1', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p2_sticu_wait2', 'rotation_boundary', '{"when": "day_after_end"}'),
  ('uth_role_p2_picu_panes_wait1', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p2_picu_panes_wait2', 'rotation_boundary', '{"when": "day_after_end"}'),
  ('uth_role_p3_nticu_wait1', 'rotation_boundary', '{"when": "day_before_start"}'),
  ('uth_role_p3_nticu_wait2', 'rotation_boundary', '{"when": "day_after_end"}')
) AS v(id, template, params)
WHERE r.id = v.id AND r."programId" = 'cmwjx5zu8000001p15jkyr9p3' AND r."template" = 'custom' AND r."enabled" = false;

UPDATE "Rule"
SET "template" = 'share_of_shifts', "updatedAt" = now(),
    "params" = jsonb_build_object('match', "params"->'match', 'op', 'min', 'pct', 80),
    "notes" = 'At least 80% of the shifts they work in the interval (16 of 20 for the full 160 hours of 8-hour shifts; pro-rated hours keep the 80%).'
WHERE id = 'uth_role_p1_mhh_pem_rule1' AND "programId" = 'cmwjx5zu8000001p15jkyr9p3' AND "template" = 'count'
  AND "params"->>'op' = 'min' AND ("params"->>'n')::numeric = 16;
