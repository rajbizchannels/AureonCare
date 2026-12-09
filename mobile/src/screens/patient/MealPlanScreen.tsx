import React, { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Salad } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, EmptyState, ErrorNote, Segmented, SectionLabel, Skeleton } from '@/components/ui';
import { DocumentActions } from '@/components/DocumentActions';
import { formatDate, useResource } from '@/lib/useResource';
import { dayOfPlan, mealLabel } from '@/lib/programmes';
import { useLayout } from '@/lib/device';
import { radius, space, type, HIT_SLOP_MIN } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { SharedMealPlan } from '@/lib/api';

const num = (v: number | string | null | undefined): number | null => {
  const n = Number(v);
  return v === null || v === undefined || v === '' || !Number.isFinite(n) ? null : n;
};

/**
 * The meal plan the dietitian shared, read-only, one day at a time. Nutrition
 * practices only: reached from More when `/features` reports mealPlans.
 * Editing stays with the practitioner on the web.
 */
export const PatientMealPlanScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account, actorIsPortal } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const patientId = account?.id;
  const [planIndex, setPlanIndex] = useState(0);
  const [day, setDay] = useState(1);
  const [docError, setDocError] = useState<string | null>(null);

  const plans = useResource<SharedMealPlan[]>(
    () => (patientId && actorIsPortal ? api.listMealPlans(patientId) : Promise.resolve([])),
    [api, patientId, actorIsPortal]
  );

  const current = plans.data?.[Math.min(planIndex, (plans.data?.length ?? 1) - 1)];
  const days = Math.max(1, Number(current?.plan.days ?? 7));
  const meals = useMemo(() => (current ? dayOfPlan(current.items, day) : []), [current, day]);
  const dayKcal = useMemo(
    () => meals.reduce((sum, g) => sum + g.items.reduce((s, i) => s + (num(i.kcal) ?? 0), 0), 0),
    [meals]
  );

  if (plans.loading) {
    return (
      <View style={[styles.fill, { paddingHorizontal: gutter, paddingTop: space.lg }]}>
        <Skeleton rows={4} />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.fill}
      contentContainerStyle={[styles.content, { paddingHorizontal: gutter, maxWidth: maxContentWidth }]}
      refreshControl={
        <RefreshControl refreshing={plans.refreshing} onRefresh={plans.refresh} tintColor={colors.accent} />
      }
    >
      {plans.error ? <ErrorNote message={plans.error} onRetry={() => void plans.retry()} /> : null}

      {!plans.error && !current ? (
        <EmptyState
          icon={<Salad size={34} color={colors.textFaint} />}
          title="No meal plan yet"
          hint="When your dietitian shares a plan with you, it appears here."
        />
      ) : null}

      {current ? (
        <>
          {(plans.data?.length ?? 0) > 1 ? (
            <Segmented
              options={(plans.data ?? []).map((p, i) => ({ value: String(i), label: p.plan.title }))}
              value={String(planIndex)}
              onChange={(v) => {
                setPlanIndex(Number(v));
                setDay(1);
              }}
            />
          ) : null}

          <Card>
            <Text style={styles.title} accessibilityRole="header">
              {current.plan.title}
            </Text>
            {current.plan.goal ? <Text style={styles.meta}>{current.plan.goal}</Text> : null}
            <Text style={styles.meta}>
              {[
                current.plan.start_date ? `From ${formatDate(current.plan.start_date)}` : null,
                current.plan.end_date ? `to ${formatDate(current.plan.end_date)}` : null,
                num(current.plan.target_kcal) ? `Target ${Math.round(num(current.plan.target_kcal) as number)} kcal a day` : null,
              ]
                .filter(Boolean)
                .join(' ')}
            </Text>
            {current.plan.notes ? <Text style={styles.notes}>{current.plan.notes}</Text> : null}
            <DocumentActions
              doc={{ kind: 'mealPlan', planId: current.plan.id, title: current.plan.title }}
              label="The whole plan as a PDF"
              onError={setDocError}
              style={styles.docRow}
            />
          </Card>
          {docError ? <ErrorNote message={docError} /> : null}

          {days > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
              {Array.from({ length: days }, (_, i) => i + 1).map((d) => (
                <Pressable
                  key={d}
                  onPress={() => setDay(d)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: d === day }}
                  accessibilityLabel={`Day ${d}`}
                  style={[styles.day, d === day && styles.dayOn]}
                >
                  <Text style={[styles.dayLabel, d === day && styles.dayLabelOn]}>Day {d}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          {meals.length === 0 ? <Text style={styles.meta}>Nothing planned for this day.</Text> : null}

          {meals.map((group) => (
            <View key={group.meal} style={styles.section}>
              <SectionLabel>{mealLabel(group.meal)}</SectionLabel>
              <Card style={styles.mealCard}>
                {group.items.map((item, i) => (
                  <View key={item.id} style={[styles.line, i > 0 && styles.lineDivided]}>
                    <View style={styles.grow}>
                      <Text style={styles.food}>{item.name}</Text>
                      <Text style={styles.meta}>
                        {[item.serving_note, num(item.quantity_g) ? `${Math.round(num(item.quantity_g) as number)} g` : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                      {item.notes ? <Text style={styles.notes}>{item.notes}</Text> : null}
                    </View>
                    {num(item.kcal) !== null ? (
                      <Text style={styles.kcal}>{Math.round(num(item.kcal) as number)} kcal</Text>
                    ) : null}
                  </View>
                ))}
              </Card>
            </View>
          ))}

          {meals.length > 0 ? (
            <Text style={styles.total}>About {Math.round(dayKcal)} kcal on day {day}</Text>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  content: { paddingVertical: space.lg, gap: space.md, alignSelf: 'center', width: '100%' },
  title: { ...type.lg, color: c.text, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary, marginTop: 2 },
  notes: { ...type.sm, color: c.textStrong, marginTop: space.sm },
  days: { gap: space.sm },
  day: {
    minHeight: HIT_SLOP_MIN,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    justifyContent: 'center',
  },
  dayOn: { backgroundColor: c.accentFrom, borderColor: c.accentFrom },
  dayLabel: { ...type.sm, color: c.textSecondary, fontWeight: '600' },
  dayLabelOn: { color: c.onAccent },
  section: { gap: space.sm },
  mealCard: { paddingVertical: space.sm },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.sm },
  lineDivided: { borderTopWidth: 1, borderTopColor: c.hairline },
  grow: { flex: 1, minWidth: 0 },
  food: { ...type.base, color: c.text, fontWeight: '500' },
  kcal: { ...type.sm, color: c.textSecondary },
  total: { ...type.sm, color: c.textMuted, textAlign: 'right' },
  docRow: { marginTop: space.sm, borderTopWidth: 1, borderTopColor: c.hairline, paddingTop: space.xs },
}));
