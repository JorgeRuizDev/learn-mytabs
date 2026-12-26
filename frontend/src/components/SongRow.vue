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
    <li class="song-row" :data-id="entry.id">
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
    gap: 8px 14px;
    padding: 18px 20px;
    background: var(--surface);
    border: 1px solid var(--edge);
    border-radius: 13px;
    margin-bottom: 10px;
    transition: border-color .15s;

    &:hover,
    &:focus-within {
        border-color: #565c68;
    }
}

.fav-btn {
    background: none;
    border: none;
    padding: 8px;
    color: var(--muted);
    &:hover,
    &.fav-active {
        color: var(--accent);
    }
}

.song {
    flex: 1 1 260px;
    min-width: 0;
    overflow-wrap: anywhere;
}
.title {
    font-size: 1.06rem;
    font-weight: 620;
    letter-spacing: -.02em;
}
.arrangement {
    margin-left: 8px;
    color: var(--muted);
}

.details,
.matches {
    display: flex;
    flex-wrap: wrap;
    gap: 0 12px;
    font-size: .85rem;
    color: var(--muted);
}

.details a {
    color: var(--muted);
    &:hover {
        color: var(--accent);
    }
}
.matches {
    flex-direction: column;
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
    a {
        margin-right: 8px;
    }
}

.actions {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    .btn {
        border-color: transparent;
    }
}

@media (max-width: 650px) {
    .song-row {
        padding: 14px;
        gap: 10px;
    }
    .song {
        flex-basis: calc(100% - 50px);
    }
}
</style>
