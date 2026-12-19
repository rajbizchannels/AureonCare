import React, { useMemo, useState } from 'react';
import { FlatList, Linking, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { CalendarDays, ChevronLeft, ChevronRight, Video } from 'lucide-react-native';
import { useSession } from '@/context/SessionContext';
import { Card, Chip, EmptyState, ErrorNote, Loading, PrimaryButton } from '@/components/ui';
import { formatTime, humanStatus, useResource } from '@/lib/useResource';
import { useLayout } from '@/lib/device';
import { space, type } from '@/theme/tokens';
import { makeStyles, useTheme } from '@/theme';
import type { Appointment, Location } from '@/lib/api';
import { localDay, timeOf, toDate } from '@/lib/time';
import { calendarEligible } from '@/lib/calendarEvents';
import { CalendarButton } from '@/components/CalendarButton';

// The device's calendar day — toISOString() gave UTC's, filing late-evening/early-morning visits under the wrong day.
const dayKey = (d: Date | null): string => (d ? localDay(d) : '');
const addDays = (d: Date, n: number): Date => new Date(d.getTime() + n * 86400000);

/**
 * The clinician's day.
 *
 * A phone gets an agenda — a week grid at that width is unreadable. A tablet
 * has room for the week strip to sit above it, which is the one genuinely
 * useful thing the extra width buys here.
 */
export const StaffScheduleScreen: React.FC = () => {
  const { colors } = useTheme();
  const styles = useStyles();
  const { api } = useSession();
  const { gutter, isTablet } = useLayout();
  const [anchor, setAnchor] = useState(() => new Date());

  const appointments = useResource<Appointment[]>(() => api.listAppointments(), [api]);
  // Site names for the calendar event's location; optional, so a failure is just "no name".
  const locations = useResource<Location[]>(() => api.listLocations().catch(() => []), [api]);
  const [calendarNote, setCalendarNote] = useState<{ text: string; isError: boolean } | null>(null);
  const siteFor = (id: string | null | undefined): string | null => {
    const all = locations.data ?? [];
    const site = id ? all.find((l) => l.id === id) : all.find((l) => l.isPrimary);
    return site?.name ?? null;
  };

  const week = useMemo(() => {
    // Monday-first week containing the anchor.
    const start = addDays(anchor, -((anchor.getDay() + 6) % 7));
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [anchor]);

  const byDay = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of appointments.data ?? []) {
      const key = dayKey(toDate(a.start_time));
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [appointments.data]);

  const rows = (appointments.data ?? [])
    .filter((a) => dayKey(toDate(a.start_time)) === dayKey(anchor))
    .sort((a, b) => timeOf(a.start_time) - timeOf(b.start_time));

  if (appointments.loading) return <Loading />;

  return (
    <View style={styles.fill}>
      <View style={styles.weekBar}>
        <View style={[styles.weekHeader, { paddingHorizontal: gutter }]}>
          <Pressable onPress={() => setAnchor(addDays(anchor, -7))} accessibilityLabel="Previous week" style={styles.arrow}>
            <ChevronLeft size={18} color={colors.textSecondary} />
          </Pressable>
          <Text style={styles.monthLabel}>
            {anchor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
          </Text>
          <Pressable onPress={() => setAnchor(addDays(anchor, 7))} accessibilityLabel="Next week" style={styles.arrow}>
            <ChevronRight size={18} color={colors.textSecondary} />
          </Pressable>
        </View>

        <View style={[styles.week, { paddingHorizontal: gutter / 2 }]}>
          {week.map((d) => {
            const selected = dayKey(d) === dayKey(anchor);
            const count = byDay.get(dayKey(d)) ?? 0;
            return (
              <Pressable
                key={dayKey(d)}
                onPress={() => setAnchor(d)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={[styles.dayCell, selected && styles.dayCellOn]}
              >
                <Text style={[styles.dow, selected && styles.dayOn]}>
                  {d.toLocaleDateString(undefined, { weekday: 'narrow' })}
                </Text>
                <Text style={[styles.dayNum, selected && styles.dayOn]}>{d.getDate()}</Text>
                {/* Load at a glance — on a tablet there is room for the count. */}
                {count > 0 &&
                  (isTablet ? (
                    <Text style={[styles.dayCount, selected && styles.dayOn]}>{count}</Text>
                  ) : (
                    <View style={[styles.dot, selected && styles.dotOn]} />
                  ))}
              </Pressable>
            );
          })}
        </View>
      </View>

      {appointments.error ? (
        <View style={{ paddingHorizontal: gutter, paddingTop: space.md }}>
          <ErrorNote message={appointments.error} />
        </View>
      ) : null}
      {calendarNote ? (
        <View style={{ paddingHorizontal: gutter, paddingTop: space.md }}>
          {calendarNote.isError ? (
            <ErrorNote message={calendarNote.text} />
          ) : (
            <Text style={styles.note} accessibilityLiveRegion="polite">
              {calendarNote.text} The event shows the patient's initials only.
            </Text>
          )}
        </View>
      ) : null}

      <FlatList
        data={rows}
        keyExtractor={(a) => a.id}
        contentContainerStyle={[styles.list, { paddingHorizontal: gutter }]}
        refreshControl={
          <RefreshControl
            refreshing={appointments.refreshing}
            onRefresh={appointments.refresh}
            tintColor={colors.accent}
          />
        }
        ListEmptyComponent={
          <EmptyState
            icon={<CalendarDays size={34} color={colors.textFaint} />}
            title="Nothing scheduled"
            hint={anchor.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}
          />
        }
        renderItem={({ item }) => (
          <View style={styles.agendaRow}>
            <Text style={styles.agendaTime}>{formatTime(item.start_time)}</Text>
            <Card style={styles.agendaCard}>
              <View style={styles.agendaTop}>
                <View style={styles.grow}>
                  <Text style={styles.agendaTitle}>{item.reason ?? item.appointment_type ?? 'Appointment'}</Text>
                  <Text style={styles.agendaMeta}>
                    {formatTime(item.start_time)}–{formatTime(item.end_time)}
                    {item.duration_minutes ? ` · ${item.duration_minutes} min` : ''}
                  </Text>
                </View>
                {item.status ? (
                  <Chip
                    label={`${humanStatus(item.status)}${item.responded_via === 'whatsapp' ? ' · via WhatsApp' : ''}`}
                    tone={item.status === 'cancelled' ? 'danger' : item.status === 'completed' ? 'success' : 'neutral'}
                  />
                ) : null}
              </View>

              {calendarEligible(item) ? (
                <CalendarButton
                  appointment={item}
                  audience="staff"
                  place={siteFor(item.location_id)}
                  onMessage={(m, isError) => setCalendarNote(m ? { text: m, isError: Boolean(isError) } : null)}
                  compact
                />
              ) : null}

              {item.meeting_url ? (
                <PrimaryButton
                  label="Start visit"
                  icon={<Video size={16} color={colors.onAccent} />}
                  onPress={() => void Linking.openURL(item.meeting_url as string).catch(() => undefined)}
                  style={styles.startBtn}
                />
              ) : null}
            </Card>
          </View>
        )}
      />
    </View>
  );
};

const useStyles = makeStyles((c) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: c.bg },
  weekBar: { backgroundColor: c.surface, borderBottomWidth: 1, borderBottomColor: c.hairline },
  weekHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: space.md },
  arrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthLabel: { ...type.base, color: c.text, fontWeight: '600' },
  week: { flexDirection: 'row', paddingBottom: space.md },
  dayCell: { flex: 1, alignItems: 'center', paddingVertical: space.sm, borderRadius: 9, gap: 4 },
  dayCellOn: { backgroundColor: c.accentFrom },
  dow: { ...type.xs, color: c.textMuted },
  dayNum: { ...type.base, color: c.textStrong, fontWeight: '600' },
  dayOn: { color: c.onAccent },
  dayCount: { ...type.xs, color: c.textMuted },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: c.accent },
  dotOn: { backgroundColor: c.onAccent },
  list: { paddingVertical: space.md, gap: space.sm, flexGrow: 1 },
  agendaRow: { flexDirection: 'row', gap: space.md },
  agendaTime: { ...type.sm, color: c.textMuted, width: 46, paddingTop: space.md, fontWeight: '600' },
  agendaCard: { flex: 1, padding: space.md },
  agendaTop: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  grow: { flex: 1, minWidth: 0 },
  agendaTitle: { ...type.base, color: c.text, fontWeight: '600' },
  agendaMeta: { ...type.sm, color: c.textSecondary, marginTop: 2 },
  startBtn: { marginTop: space.md },
  note: { ...type.sm, color: c.successText },
}));
