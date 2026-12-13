import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View,
} from 'react-native';
import { Camera, ChevronLeft, ChevronRight, ImagePlus, MessageSquare, Plus, ScanBarcode, Trash2, UtensilsCrossed, X } from 'lucide-react-native';
import { BarcodeScannerSheet } from '@/components/BarcodeScannerSheet';
import { useSession } from '@/context/SessionContext';
import {
  Card, EmptyState, ErrorNote, Field, PrimaryButton, SectionLabel, Segmented, Skeleton,
} from '@/components/ui';
import { useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import {
  MEALS, blankDraft, byMeal, dayTotals, draftBody, draftProblem, entryDetail, isoDay, mealLabel, progress, shiftDay,
  type DiaryDraft, type DiaryEntry, type DiaryPage, type FoodHit,
} from '@/lib/foodDiary';
import { PhotoPermissionError, pickMealPhoto, type MealPhoto } from '@/lib/mealPhoto';
import { radius, space, type, HIT_SLOP_MIN } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';

const n0 = (v: number | null | undefined) => (v === null || v === undefined ? '' : Math.round(v).toLocaleString());

const dayTitle = (day: string, today: string): string => {
  if (day === today) return 'Today';
  if (day === shiftDay(today, -1)) return 'Yesterday';
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y as number, (m as number) - 1, d as number).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
};

/**
 * The patient's food diary: one day at a time against the targets of the
 * meal plan their practitioner shared, meal by meal. Add a line by searching
 * the food list (servings or grams) or typing it in, with an optional photo;
 * remove what you logged. The practitioner reviews it in the chart, and any
 * comment they share shows here. Nutrition practices only: reached from More
 * when `/features` reports foodDiary.
 */
export const PatientFoodDiaryScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, account, actorIsPortal } = useSession();
  const { gutter, maxContentWidth } = useLayout();
  const patientId = account?.id;
  const today = isoDay(new Date());
  const [day, setDay] = useState(today);
  const [draft, setDraft] = useState<DiaryDraft | null>(null);
  const [photo, setPhoto] = useState<MealPhoto | null>(null);
  const [hits, setHits] = useState<FoodHit[]>([]);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const diary = useResource<DiaryPage | null>(
    () => (patientId && actorIsPortal ? api.getFoodDiary(patientId, day, day) : Promise.resolve(null)),
    [api, patientId, actorIsPortal, day]
  );

  // Food search, debounced; stops once a food is picked.
  const query = draft && !draft.picked ? draft.query.trim() : '';
  useEffect(() => {
    if (!patientId || query.length < 2) {
      setHits([]);
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      api.searchDiaryFoods(patientId, query).then((r) => alive && setHits(r.slice(0, 8)), () => alive && setHits([]));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [api, patientId, query]);

  const entries = diary.data?.entries ?? [];
  const totals = useMemo(() => dayTotals(entries, day), [entries, day]);
  const meals = useMemo(() => byMeal(entries, day, diary.data?.meals ?? MEALS), [entries, day, diary.data?.meals]);
  const targets = diary.data?.targets ?? null;
  const review = diary.data?.reviews?.[0];
  const labels = diary.data?.mealLabels;

  const set = (patch: Partial<DiaryDraft>) => {
    setError(null);
    setDraft((d) => (d ? { ...d, ...patch } : d));
  };
  const openForm = (meal: string) => {
    setInfo(null);
    setError(null);
    setPhoto(null);
    setDraft(blankDraft(meal));
  };

  const addPhoto = useCallback(async (from: 'camera' | 'library') => {
    setError(null);
    try {
      const p = await pickMealPhoto(from);
      if (p) setPhoto(p);
    } catch (e) {
      setError(e instanceof PhotoPermissionError || e instanceof Error ? e.message : 'Could not add the photo.');
    }
  }, []);

  const save = useCallback(async () => {
    if (!draft || !patientId || busy) return;
    const problem = draftProblem(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy('save');
    setError(null);
    try {
      await api.addDiaryEntry(patientId, draftBody(draft, day, photo?.base64));
      setInfo(`Added to ${mealLabel(draft.meal, labels).toLowerCase()}.`);
      setDraft(null);
      setPhoto(null);
      await diary.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the entry.');
    } finally {
      setBusy(null);
    }
  }, [api, busy, day, diary, draft, labels, patientId, photo]);

  const remove = useCallback(
    (e: DiaryEntry) => {
      if (!patientId) return;
      const go = async () => {
        setBusy(e.id);
        setError(null);
        try {
          await api.deleteDiaryEntry(patientId, e.id);
          setInfo(`Removed ${e.name}.`);
          await diary.reload();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Could not remove the entry.');
        } finally {
          setBusy(null);
        }
      };
      if (Platform.OS === 'web') return void go();
      Alert.alert('Remove from your diary?', e.name, [
        { text: 'Keep it', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: () => void go() },
      ]);
    },
    [api, diary, patientId]
  );

  if (!actorIsPortal) {
    return (
      <EmptyState
        icon={<UtensilsCrossed size={34} color={colors.textFaint} />}
        title="The food diary is in the patient portal"
        hint="Sign in with your patient portal account to keep your food diary."
      />
    );
  }

  const kcalProgress = progress(totals.kcal, targets?.kcal);
  const macros = [
    { key: 'protein_g', label: 'Protein', value: totals.protein_g, target: targets?.protein_g },
    { key: 'carbs_g', label: 'Carbs', value: totals.carbs_g, target: targets?.carbs_g },
    { key: 'fat_g', label: 'Fat', value: totals.fat_g, target: targets?.fat_g },
    { key: 'fibre_g', label: 'Fibre', value: totals.fibre_g, target: null },
  ] as const;

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingHorizontal: gutter, maxWidth: maxContentWidth }]}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={diary.refreshing} onRefresh={diary.refresh} tintColor={colors.accent} />}
      >
        {/* ── the day ── */}
        <View style={styles.dayNav}>
          <Pressable onPress={() => setDay(shiftDay(day, -1))} accessibilityRole="button" accessibilityLabel="Previous day" style={styles.arrow}>
            <ChevronLeft size={20} color={colors.textSecondary} />
          </Pressable>
          <Text style={styles.dayLabel} accessibilityRole="header">{dayTitle(day, today)}</Text>
          <Pressable
            onPress={() => setDay(shiftDay(day, 1))}
            disabled={day >= today}
            accessibilityRole="button"
            accessibilityLabel="Next day"
            accessibilityState={{ disabled: day >= today }}
            style={[styles.arrow, day >= today && styles.disabled]}
          >
            <ChevronRight size={20} color={colors.textSecondary} />
          </Pressable>
        </View>

        {diary.error ? <ErrorNote message={diary.error} onRetry={() => void diary.retry()} /> : null}

        {diary.loading ? (
          <Skeleton rows={3} />
        ) : (
          <>
            <Card style={styles.summary}>
              <Text style={styles.kcal}>
                {n0(totals.kcal)} kcal
                {targets?.kcal ? <Text style={styles.meta}>{`  of ${n0(targets.kcal)} kcal in your plan`}</Text> : null}
              </Text>
              {kcalProgress ? (
                <View style={styles.track} accessibilityLabel={`${Math.round(kcalProgress.fraction * 100)} percent of your daily target`}>
                  <View style={[styles.fillBar, kcalProgress.over && styles.overBar, { width: `${kcalProgress.fraction * 100}%` }]} />
                </View>
              ) : null}
              <View style={styles.macros}>
                {macros.map((m) => {
                  const p = progress(m.value, m.target);
                  return (
                    <View key={m.key} style={styles.macro}>
                      <Text style={styles.macroValue}>
                        {n0(m.value)}
                        {m.target ? <Text style={styles.macroOf}>{`/${n0(m.target)}`}</Text> : null} g
                      </Text>
                      <Text style={styles.macroLabel}>{m.label}</Text>
                      {p ? (
                        <View style={styles.trackThin}>
                          <View style={[styles.fillBar, p.over && styles.overBar, { width: `${p.fraction * 100}%` }]} />
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
              {totals.unknown > 0 ? (
                <Text style={styles.hint}>
                  {totals.unknown === 1 ? '1 line you typed in has' : `${totals.unknown} lines you typed in have`} no nutrients, so the totals are lower than what you ate.
                </Text>
              ) : null}
              <Text style={styles.hint}>
                {targets ? `Targets from “${targets.title ?? 'your meal plan'}”. ` : ''}Your practitioner can see your diary.
              </Text>
            </Card>

            {review ? (
              <Card style={styles.review}>
                <View style={styles.reviewHead}>
                  <MessageSquare size={16} color={colors.accent} />
                  <Text style={styles.reviewTitle}>From {review.reviewed_by_name?.trim() || 'your practitioner'}</Text>
                </View>
                <Text style={styles.reviewText}>{review.comment}</Text>
              </Card>
            ) : null}

            {error ? <ErrorNote message={error} /> : null}
            {info && !error ? <Text style={styles.info} accessibilityLiveRegion="polite">{info}</Text> : null}

            {/* ── adding a line ── */}
            {draft ? (
              <Card style={styles.form}>
                <Text style={styles.formTitle}>Add to {mealLabel(draft.meal, labels)}</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills} keyboardShouldPersistTaps="handled">
                  {(diary.data?.meals ?? MEALS).map((m) => (
                    <Pressable
                      key={m}
                      onPress={() => set({ meal: m })}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: draft.meal === m }}
                      style={[styles.pill, draft.meal === m && styles.pillOn]}
                    >
                      <Text style={[styles.pillLabel, draft.meal === m && styles.pillLabelOn]}>{mealLabel(m, labels)}</Text>
                    </Pressable>
                  ))}
                </ScrollView>

                <Field
                  label="What did you eat or drink?"
                  value={draft.picked ? draft.picked.name : draft.query}
                  onChangeText={(v) => set({ query: v, picked: null, unit: draft.picked ? 'servings' : draft.unit })}
                  placeholder="Search, or type it in"
                  autoCorrect={false}
                />
                {!draft.picked ? (
                  <Pressable onPress={() => setScanning(true)} accessibilityRole="button" style={styles.linkRow}>
                    <ScanBarcode size={16} color={colors.textSecondary} />
                    <Text style={styles.linkText}>Scan a barcode</Text>
                  </Pressable>
                ) : null}
                {draft.picked ? (
                  <Pressable onPress={() => set({ picked: null })} accessibilityRole="button" style={styles.linkRow}>
                    <X size={14} color={colors.textSecondary} />
                    <Text style={styles.linkText}>Choose a different food</Text>
                  </Pressable>
                ) : null}
                {!draft.picked && hits.length > 0 ? (
                  <View style={styles.hits}>
                    {hits.map((f, i) => (
                      <Pressable
                        key={`${f.source}:${f.id}`}
                        onPress={() => set({ picked: f, unit: 'servings', amount: '' })}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.hit, i > 0 && styles.hitDivided, pressed && styles.pressed]}
                      >
                        <Text style={styles.hitName}>{f.name}</Text>
                        <Text style={styles.hitMeta}>
                          {[f.serving_label, f.kcal != null && f.kcal !== '' ? `${Math.round(Number(f.kcal))} kcal / 100 g` : null].filter(Boolean).join(' · ')}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null}
                {!draft.picked && draft.query.trim().length >= 2 ? (
                  <Text style={styles.hint}>Not in the list? Save it as you typed it.</Text>
                ) : null}

                <View style={styles.amountRow}>
                  <Field
                    label="Amount"
                    value={draft.amount}
                    onChangeText={(v) => set({ amount: v })}
                    keyboardType="decimal-pad"
                    placeholder={draft.picked && draft.unit === 'servings' ? '1' : 'optional'}
                    style={styles.amount}
                  />
                  {draft.picked ? (
                    <Segmented<'servings' | 'grams'>
                      value={draft.unit}
                      onChange={(u) => set({ unit: u })}
                      options={[
                        { value: 'servings', label: draft.picked.serving_label ? `× ${draft.picked.serving_label}` : 'servings' },
                        { value: 'grams', label: 'grams' },
                      ]}
                      style={styles.unit}
                    />
                  ) : (
                    <Text style={styles.unitFixed}>grams</Text>
                  )}
                </View>

                <Field label="Notes" value={draft.notes} onChangeText={(v) => set({ notes: v })} placeholder="Optional: how you felt, where you ate" />

                {photo ? (
                  <View style={styles.photoRow}>
                    <Image source={{ uri: photo.uri }} style={styles.preview} accessibilityLabel="Photo of your meal" />
                    <Pressable onPress={() => setPhoto(null)} accessibilityRole="button" style={styles.linkRow}>
                      <X size={14} color={colors.textSecondary} />
                      <Text style={styles.linkText}>Remove photo</Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={styles.photoRow}>
                    <Pressable onPress={() => void addPhoto('camera')} accessibilityRole="button" style={styles.linkRow}>
                      <Camera size={16} color={colors.accent} />
                      <Text style={styles.actionText}>Take a photo</Text>
                    </Pressable>
                    <Pressable onPress={() => void addPhoto('library')} accessibilityRole="button" style={styles.linkRow}>
                      <ImagePlus size={16} color={colors.accent} />
                      <Text style={styles.actionText}>Choose a photo</Text>
                    </Pressable>
                  </View>
                )}

                <PrimaryButton label="Add to diary" onPress={() => void save()} busy={busy === 'save'} />
                <Pressable onPress={() => { setDraft(null); setPhoto(null); setError(null); }} accessibilityRole="button" style={styles.cancel}>
                  <Text style={styles.linkText}>Cancel</Text>
                </Pressable>
              </Card>
            ) : null}

            {/* ── the meals ── */}
            {meals.map((group) => (
              <View key={group.meal} style={styles.section}>
                <View style={styles.sectionHead}>
                  <SectionLabel>{mealLabel(group.meal, labels)}</SectionLabel>
                  <Pressable
                    onPress={() => openForm(group.meal)}
                    accessibilityRole="button"
                    accessibilityLabel={`Add to ${mealLabel(group.meal, labels)}`}
                    hitSlop={8}
                    style={styles.addBtn}
                  >
                    <Plus size={16} color={colors.accent} />
                    <Text style={styles.actionText}>Add</Text>
                  </Pressable>
                </View>
                {group.entries.length > 0 ? (
                  <Card style={styles.mealCard}>
                    {group.entries.map((e, i) => (
                      <View key={e.id} style={[styles.line, i > 0 && styles.lineDivided]}>
                        <View style={styles.grow}>
                          <Text style={styles.food}>{e.name}</Text>
                          {entryDetail(e) ? <Text style={styles.meta}>{entryDetail(e)}</Text> : null}
                          {e.notes ? <Text style={styles.notes}>{e.notes}</Text> : null}
                          {e.logged_by !== 'patient' ? <Text style={styles.hint}>Added by your practice</Text> : null}
                          {e.has_photo && patientId ? (
                            <Image
                              source={api.diaryPhotoSource(patientId, e.id)}
                              style={styles.thumb}
                              accessibilityLabel={`Photo of ${e.name}`}
                            />
                          ) : null}
                        </View>
                        {e.logged_by === 'patient' ? (
                          <Pressable
                            onPress={() => remove(e)}
                            disabled={busy === e.id}
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${e.name}`}
                            hitSlop={8}
                            style={styles.trash}
                          >
                            <Trash2 size={18} color={colors.danger} />
                          </Pressable>
                        ) : null}
                      </View>
                    ))}
                  </Card>
                ) : null}
              </View>
            ))}
          </>
        )}
      </ScrollView>
      <BarcodeScannerSheet
        visible={scanning}
        onClose={() => setScanning(false)}
        onCode={async (gtin) => {
          if (!patientId) return;
          const food = await api.lookupDiaryBarcode(patientId, gtin);
          set({ picked: food, query: food.name, unit: 'servings', amount: '' });
          setScanning(false);
        }}
      />
    </KeyboardAvoidingView>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  content: { paddingVertical: space.lg, gap: space.md, width: '100%', alignSelf: 'center', paddingBottom: space.xl * 2 },
  dayNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  arrow: { width: HIT_SLOP_MIN, height: HIT_SLOP_MIN, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.3 },
  dayLabel: { ...type.md, color: c.text, fontWeight: '600', textAlign: 'center', flex: 1 },
  summary: { gap: space.sm },
  kcal: { ...type.xl, color: c.text, fontWeight: '700' },
  meta: { ...type.sm, color: c.textSecondary, fontWeight: '400' },
  track: { height: 8, borderRadius: radius.pill, backgroundColor: c.raised, overflow: 'hidden' },
  trackThin: { height: 4, borderRadius: radius.pill, backgroundColor: c.raised, overflow: 'hidden', marginTop: 4, alignSelf: 'stretch' },
  fillBar: { height: '100%', backgroundColor: c.accentFrom, borderRadius: radius.pill },
  overBar: { backgroundColor: c.warning },
  macros: { flexDirection: 'row', gap: space.sm, marginTop: space.xs },
  macro: { flex: 1, minWidth: 0 },
  macroValue: { ...type.base, color: c.text, fontWeight: '600' },
  macroOf: { ...type.xs, color: c.textSecondary, fontWeight: '400' },
  macroLabel: { ...type.xs, color: c.textSecondary },
  hint: { ...type.xs, color: c.textMuted },
  info: { ...type.sm, color: c.successText },
  review: { gap: space.xs },
  reviewHead: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  reviewTitle: { ...type.sm, color: c.textStrong, fontWeight: '600' },
  reviewText: { ...type.base, color: c.text },
  form: { gap: space.sm },
  formTitle: { ...type.md, color: c.text, fontWeight: '600' },
  pills: { gap: space.xs },
  pill: { minHeight: 36, paddingHorizontal: space.md, borderRadius: radius.pill, borderWidth: 1, borderColor: c.border, backgroundColor: c.raised, justifyContent: 'center' },
  pillOn: { backgroundColor: c.accentFrom, borderColor: c.accentFrom },
  pillLabel: { ...type.sm, color: c.textSecondary, fontWeight: '600' },
  pillLabelOn: { color: c.onAccent },
  hits: { borderWidth: 1, borderColor: c.border, borderRadius: radius.md, backgroundColor: c.raised },
  hit: { paddingHorizontal: space.md, paddingVertical: space.sm, minHeight: HIT_SLOP_MIN, justifyContent: 'center' },
  hitDivided: { borderTopWidth: 1, borderTopColor: c.hairline },
  hitName: { ...type.base, color: c.text },
  hitMeta: { ...type.xs, color: c.textSecondary },
  amountRow: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  amount: { width: 110 },
  unit: { flex: 1 },
  unitFixed: { ...type.base, color: c.textSecondary, paddingBottom: 12 },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: space.lg, flexWrap: 'wrap' },
  preview: { width: 72, height: 72, borderRadius: radius.md, backgroundColor: c.raised },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40 },
  linkText: { ...type.sm, color: c.textSecondary },
  actionText: { ...type.sm, color: c.accent, fontWeight: '600' },
  cancel: { minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  section: { gap: space.xs },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36 },
  mealCard: { paddingVertical: space.xs },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.sm },
  lineDivided: { borderTopWidth: 1, borderTopColor: c.hairline },
  grow: { flex: 1, minWidth: 0 },
  food: { ...type.base, color: c.text, fontWeight: '500' },
  notes: { ...type.sm, color: c.textStrong, marginTop: 2 },
  thumb: { width: 96, height: 72, borderRadius: radius.sm, marginTop: space.xs, backgroundColor: c.raised },
  trash: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
}));
