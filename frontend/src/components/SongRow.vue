<script setup lang="ts">
import { computed } from "vue";
import { type CatalogTrack, type Entry, family, tuningLabel } from "../library/catalog.ts";

/** One arrangement of the library. `matches` are the tracks that the filters found. */
const props = defineProps<{ entry: Entry; matches: CatalogTrack[] }>();
defineEmits<{ fav: [] }>();

const contents = { tab: "Tab", score: "Score", chords: "Chords" };
const instruments = computed(() => {
    const counts = new Map<string, number>();
    for (const track of props.entry.tracks ?? []) counts.set(family(track), (counts.get(family(track)) ?? 0) + 1);
    return [...counts].map(([name, count]) => name + (count > 1 ? " ×" + count : "")).join(", ");
});
const details = computed(() => [props.entry.content && contents[props.entry.content], instruments.value || "Tracks not read yet"].filter(Boolean).join(" · "));
</script>

<template>
    <li class="song-row rounded" :data-id="entry.id">
        <button
            class="fav-btn"
            :class='{ "fav-active": entry.fav }'
            :aria-pressed="entry.fav"
            :aria-label="`Favorite: ${entry.title}`"
            @click='$emit("fav")'
        >
            <font-awesome-icon :icon='entry.fav ? "star" : ["far", "star"]' />
        </button>

        <div class="song">
            <!-- With a single match, open it -->
            <router-link class="info" :to="`/tab/${entry.id}${matches.length === 1 ? `?track=${matches[0].index}` : ''}`">
                <span class="title">{{ entry.title }}</span>
                <span v-if="entry.arrangement" class="arrangement">{{ entry.arrangement }}</span>
            </router-link>
            <div class="details">
                <router-link v-if="entry.artist" :to="{ name: 'artist', params: { artist: entry.artist } }">{{ entry.artist }}</router-link>
                <span>{{ details }}</span>
            </div>
            <ul v-if="matches.length" class="matches" aria-label="Matching tracks">
                <li v-for="track in matches" :key="track.index">
                    <router-link :to="`/tab/${entry.id}?track=${track.index}`">{{ track.name || family(track) }}</router-link>
                    <span>{{ [track.tuning.length ? tuningLabel(track.tuning) : "", track.level ?? "level unknown"].filter(Boolean).join(" · ") }}</span>
                </li>
            </ul>
        </div>

        <div class="actions" role="group" :aria-label="`Actions for ${entry.title}`">
            <slot />
        </div>
    </li>
</template>

<style scoped lang="scss">
.song-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    padding: 8px 10px;

    &:hover {
        background-color: rgba(0, 0, 0, 0.1);
    }
}

.fav-btn {
    background: none;
    border: none;
    padding: 6px;
    color: #9e9e9e;

    &:hover,
    &.fav-active {
        color: #ffa500;
    }
}

.song {
    flex: 1 1 260px;
    min-width: 0;
    overflow-wrap: anywhere;
}

.arrangement {
    margin-left: 8px;
    opacity: 0.75;
}

.details,
.matches {
    display: flex;
    flex-wrap: wrap;
    gap: 0 12px;
    font-size: 13px;
    color: var(--bs-secondary-color);
}

.matches {
    flex-direction: column;
    margin: 4px 0 0;
    padding: 0;
    list-style: none;

    a {
        margin-right: 8px;
    }
}

.actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
}
</style>
