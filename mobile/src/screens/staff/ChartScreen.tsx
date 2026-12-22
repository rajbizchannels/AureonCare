import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import {
  Activity, CalendarDays, FileText, FlaskConical, NotebookPen, Pill, Stethoscope,
} from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { useActivePatient } from '@/context/ActivePatientContext';
import { useNavigation } from '@react-navigation/native';
import { Chip, EmptyState, ErrorNote, Loading } from '@/components/ui';
import { QuickNoteSheet } from '@/components/QuickNoteSheet';
import { EntryActionsSheet, type EntryTarget } from '@/components/EntryActionsSheet';
import { canMarkPart2, canSendEuErx, entryKey, protectedSet, rawId, tableFor, type EuErxStatus } from '@/lib/entryActions';
import { formatDate, fullName, humanStatus, useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { radius, space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import { buildTimeline, countByKind, type ChartKind } from '@/lib/chart';
import type { Appointment, Diagnosis, LabOrder, MedicalRecord, Prescription } from '@/lib/api';

/**
 * Tablet only. The full chart for the active patient, in one chronology.
 *
 * This is deliberately not the Patients summary. That screen answers "who is
 * this patient" in a glance — allergies, current medications, the last few of
 * everything. This one answers "what has happened, in order", by merging the
 * five clinical streams the API serves into a single timeline. Reading a
 * course of care means seeing a diagnosis, the prescription that followed it
 * and the lab that checked it next to each other, which no per-type list does.
 */

type KindMeta = { label: string; colour: string; Icon: React.ComponentType<{ size: number; color: string }> };

const useKindMeta = makeStyles((c): Record<ChartKind, KindMeta> => ({
  visit: { label: 'Visits', colour: c.accent, Icon: CalendarDays },
  diagnosis: { label: 'Diagnoses', colour: c.pink, Icon: Activity },
  medication: { label: 'Medications', colour: c.violet, Icon: Pill },
  lab: { label: 'Labs', colour: c.info, Icon: FlaskConical },
  document: { label: 'Documents', colour: c.textSecondary, Icon: FileText },
}));

const ORDER: ChartKind[] = ['visit', 'diagnosis', 'medication', 'lab', 'document'];

export const StaffChartScreen: React.FC = () => {
  const kindMeta = useKindMeta();
  const { colors } = useTheme();
  const styles = useStyles();
  const { api, can, role } = useSession();
  const { patient } = useActivePatient();
  const [noteOpen, setNoteOpen] = useState(false);
  const [target, setTarget] = useState<EntryTarget | null>(null);
  const navigation = useNavigation();
  const { gutter } = useLayout();
  const [filter, setFilter] = useState<ChartKind | 'all'>('all');

  const id = patient?.id;

  // Five independent requests rather than one, because that is how the API is
  // shaped; Promise.all keeps it to a single round of latency.
  const chart = useResource(async () => {
    if (!id) return null;
    const [visits, diagnoses, medications, labs, documents] = await Promise.all([
      api.listPatientAppointments(id).catch(() => [] as Appointment[]),
      api.listDiagnoses(id).catch(() => [] as Diagnosis[]),
      api.listPrescriptions(id).catch(() => [] as Prescription[]),
      api.listLabOrders(id).catch(() => [] as LabOrder[]),
      (api.listRecords(id) as Promise<MedicalRecord[]>).catch(() => [] as MedicalRecord[]),
    ]);
    // Part 2 flags and e-prescribing are extras: the chart still opens without them.
    const [part2, erx] = await Promise.all([
      api.part2Entries(id).catch(() => null),
      api.euErxStatus().catch(() => null as EuErxStatus | null),
    ]);
    return { visits, diagnoses, medications, labs, documents, part2: protectedSet(part2), erx };
  }, [api, id]);

  const mayAct = (kind: ChartKind) =>
    tableFor(kind) !== null && (canMarkPart2(role) || (kind === 'medication' && canSendEuErx(chart.data?.erx)));
  const isMarked = (kind: ChartKind, entryId: string) => {
    const t = tableFor(kind);
    return !!t && !!chart.data?.part2.has(entryKey(t, rawId(entryId)));
  };
  const open = (kind: ChartKind, entryId: string, title: string, subtitle: string) => {
    const t = tableFor(kind);
    if (!t) return;
    const id2 = rawId(entryId);
    const rx = kind === 'medication' ? chart.data?.medications.find((m) => String(m.id) === id2) : undefined;
    setTarget({ table: t, id: id2, title, subtitle, erxReference: rx?.erx_reference ?? null });
  };

  const entries = useMemo(
    () => (chart.data ? buildTimeline(chart.data, filter) : []),
    [chart.data, filter]
  );

  const counts = useMemo(
    () => (chart.data ? countByKind(chart.data) : ({} as Record<ChartKind, number>)),
    [chart.data]
  );

  if (!patient) {
    return (
      <EmptyState
        icon={<Stethoscope size={36} color={colors.textFaint} />}
        title="No patient selected"
        hint="Choose someone in Patients and their chart opens here."
      />
    );
  }

  if (chart.loading) return <Loading />;

  return (
    <View style={styles.fill}>
      <View style={[styles.header, { paddingHorizontal: gutter }]}>
        <View style={styles.nameRow}>
          <Text style={[styles.name, styles.nameGrow]}>{fullName(patient.first_name, patient.last_name)}</Text>
          {can('ehr', 'create') ? (
            <Pressable onPress={() => setNoteOpen(true)} accessibilityRole="button" accessibilityLabel="Quick note" style={styles.sickNotes}>
              <NotebookPen size={14} color={colors.accent} />
              <Text style={styles.sickNotesText}>Quick note</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => navigation.navigate('ChartSickNotes' as never)}
            accessibilityRole="button"
            accessibilityLabel="Sick notes"
            style={styles.sickNotes}
          >
            <FileText size={14} color={colors.accent} />
            <Text style={styles.sickNotesText}>Sick notes</Text>
          </Pressable>
        </View>
        <Text style={styles.meta}>
          {[patient.mrn, formatDate(patient.dob ?? patient.date_of_birth)].filter(Boolean).join(' · ')}
        </Text>

        {patient.allergies ? (
          <View style={styles.allergy}>
            <Text style={styles.allergyLabel}>ALLERGIES</Text>
            <Text style={styles.allergyValue}>{patient.allergies}</Text>
          </View>
        ) : null}

        <View style={styles.filters}>
          <FilterPill
            label="All"
            count={entries.length}
            on={filter === 'all'}
            onPress={() => setFilter('all')}
          />
          {ORDER.map((kind) => (
            <FilterPill
              key={kind}
              label={kindMeta[kind].label}
              count={counts[kind] ?? 0}
              on={filter === kind}
              onPress={() => setFilter(kind)}
            />
          ))}
        </View>
      </View>

      {chart.error ? (
        <View style={{ paddingHorizontal: gutter }}>
          <ErrorNote message={chart.error} />
        </View>
      ) : null}

      <QuickNoteSheet
        patient={noteOpen ? { id: patient.id, name: fullName(patient.first_name, patient.last_name) } : null}
        onClose={() => setNoteOpen(false)}
        onSaved={() => chart.refresh()}
      />

      <EntryActionsSheet
        target={target}
        isProtected={target ? !!chart.data?.part2.has(entryKey(target.table, target.id)) : false}
        erx={chart.data?.erx ?? null}
        onClose={() => setTarget(null)}
        onChanged={() => chart.refresh()}
      />

      <FlatList
        data={entries}
        keyExtractor={(e) => e.id}
        contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
        refreshControl={
          <RefreshControl refreshing={chart.refreshing} onRefresh={chart.refresh} tintColor={colors.accent} />
        }
        ListEmptyComponent={<EmptyState title="Nothing recorded" hint="No entries of this kind on file." />}
        renderItem={({ item }) => {
          const meta = kindMeta[item.kind];
          const Icon = meta.Icon;
          const actionable = mayAct(item.kind);
          return (
            <Pressable
              style={styles.entry}
              disabled={!actionable}
              onPress={() => open(item.kind, item.id, item.title, formatDate(item.at === -Infinity ? null : new Date(item.at).toISOString()))}
              accessibilityRole={actionable ? 'button' : undefined}
              accessibilityHint={actionable ? 'Part 2 and e-prescription actions' : undefined}
            >
              {/* A continuous rail makes the chronology readable as one thread
                  rather than five interleaved lists. */}
              <View style={styles.rail}>
                <View style={[styles.dot, { backgroundColor: meta.colour }]} />
                <View style={styles.line} />
              </View>

              <View style={styles.entryBody}>
                <View style={styles.entryTop}>
                  <Icon size={15} color={meta.colour} />
                  <Text style={styles.entryDate}>
                    {item.at === -Infinity ? 'Undated' : formatDate(new Date(item.at).toISOString())}
                  </Text>
                  {item.status ? <Chip label={humanStatus(item.status)} tone="neutral" /> : null}
                  {item.flag === 'pending_review' ? <Chip label="Awaiting review" tone="warning" /> : null}
                  {isMarked(item.kind, item.id) ? <Chip label="Part 2" tone="danger" /> : null}
                </View>
                <Text style={styles.entryTitle}>{item.title}</Text>
                {item.detail ? (
                  <Text numberOfLines={2} style={styles.entryDetail}>
                    {item.detail}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
};

const FilterPill: React.FC<{ label: string; count: number; on: boolean; onPress: () => void }> = ({
  label,
  count,
  on,
  onPress,
}) => {
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[styles.pill, on && styles.pillOn]}
    >
      <Text style={[styles.pillLabel, on && styles.pillLabelOn]}>
        {label} {count > 0 ? count : ''}
      </Text>
    </Pressable>
  );
};

const useStyles = makeStyles((c, t) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  header: {
    paddingTop: space.lg,
    paddingBottom: space.md,
    gap: space.sm,
    borderBottomWidth: 1,
    borderBottomColor: c.hairline,
    backgroundColor: c.surface,
  },
  name: { ...type.xl, color: c.text, fontWeight: '700' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  nameGrow: { flex: 1 },
  sickNotes: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 36, paddingHorizontal: space.sm },
  sickNotesText: { ...type.sm, color: c.accent, fontWeight: '600' },
  meta: { ...type.sm, color: c.textSecondary },
  allergy: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: t.dangerSoft,
    borderWidth: 1,
    borderColor: t.dangerBorder,
  },
  allergyLabel: { ...type.xs, color: c.danger, fontWeight: '700', letterSpacing: 0.6 },
  allergyValue: { ...type.sm, color: c.text, fontWeight: '600', flex: 1 },
  filters: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: space.xs },
  pill: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: c.border,
  },
  pillOn: { backgroundColor: c.accentFrom, borderColor: c.accentFrom },
  pillLabel: { ...type.xs, color: c.textSecondary, fontWeight: '600' },
  pillLabelOn: { color: c.onAccent },
  list: { paddingTop: space.md, paddingBottom: space.xl, flexGrow: 1 },
  entry: { flexDirection: 'row', gap: space.md },
  rail: { width: 12, alignItems: 'center' },
  dot: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
  line: { flex: 1, width: 1, backgroundColor: c.hairline, marginTop: 2 },
  entryBody: { flex: 1, paddingBottom: space.lg },
  entryTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap' },
  entryDate: { ...type.xs, color: c.textMuted },
  entryTitle: { ...type.md, color: c.text, fontWeight: '600', marginTop: 3 },
  entryDetail: { ...type.sm, color: c.textSecondary, marginTop: 2 },
}));
