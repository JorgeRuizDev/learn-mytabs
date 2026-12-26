<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { generalError, getSetting, successMessage } from "../app.ts";
import SongRow from "../components/SongRow.vue";
import {
    type Entry,
    families,
    filterEntries,
    type Filters,
    filtersTracks,
    levels,
    matchingTracks,
    normalize,
    noteName,
    searchText,
    type Sort,
    sortEntries,
    sorts,
    standardTunings,
    tuningLabel,
    tuningsOf,
} from "../library/catalog.ts";
import { cloud, importGuests } from "../library/cloud.ts";
import { exportSong } from "../library/files.ts";
import { keepShell } from "../library/shell.ts";
import {
    changed,
    createList,
    deleteList,
    deleteSong,
    duplicateSong,
    editSong,
    list,
    listLists,
    listTrash,
    moveInList,
    moveList,
    purgeSongs,
    renameList,
    restoreSong,
    setInList,
    type Song,
    type SongList,
} from "../library/store.ts";

const PAGE = 50;
const route = useRoute();
const router = useRouter();
// The layout creates the page again for each address, so the view never changes
const view = route.meta.library as "all" | "recent" | "favorites" | "created" | "trash" | "artist" | "list";
const listId = view === "list" ? String(route.params.id) : "";
const artist = view === "artist" ? String(route.params.artist) : "";

const entries = shallowRef<Entry[]>([]);
const deleted = shallowRef<Entry[]>([]);
const lists = shallowRef<SongList[]>([]);
const ready = ref(false);

/** What to recover when coming back to this view */
const noFilters: Filters = { query: "", instrument: "", tuning: "", level: "" };
const defaultSort: Sort | "list" = view === "list" ? "list" : view === "recent" ? "opened" : view === "all" && getSetting().groupByArtist ? "folder" : view === "all" ? "added" : "title";
const stateKey = "library:" + route.path;
const state = reactive({ ...noFilters, sort: defaultSort, custom: false, limit: PAGE, scroll: 0 });
try {
    Object.assign(state, JSON.parse(sessionStorage.getItem(stateKey) ?? "{}"));
} catch {
    // Start without filters
}
function saveState() {
    sessionStorage.setItem(stateKey, JSON.stringify({ ...state, scroll: window.scrollY }));
}
// Before the page changes, while the position is still the one of the list
const stopSaving = router.beforeEach(saveState);

const byId = computed(() => new Map(entries.value.map((entry) => [entry.id, entry])));
const currentList = computed(() => lists.value.find(({ id }) => id === listId));
const listEntries = (songs: SongList) => songs.songs.flatMap((id) => byId.value.get(id) ?? []);
const inView = computed(() => {
    switch (view) {
        case "recent":
            return entries.value.filter((entry) => entry.lastAccessAt);
        case "favorites":
            return entries.value.filter((entry) => entry.fav);
        case "created":
            return entries.value.filter((entry) => entry.created);
        case "trash":
            return deleted.value;
        case "artist":
            return entries.value.filter((entry) => normalize(entry.artist) === normalize(artist));
        case "list":
            return currentList.value ? listEntries(currentList.value) : [];
        default:
            return entries.value;
    }
});
const sorted = computed(() => state.sort === "list" ? inView.value : sortEntries(inView.value, state.sort));
const results = computed(() => filterEntries(sorted.value, state));
/** Rows to draw, with the folder where each one starts */
const rows = computed(() => {
    let last = "";
    return results.value.slice(0, state.limit).map((entry) => {
        const folder = entry.folder.join(" / ") || "Unfiled";
        const heading = state.sort === "folder" && normalize(folder) !== last ? folder : "";
        last = normalize(folder);
        return { entry, heading, matches: filtersTracks(state) ? matchingTracks(entry, state) : [] };
    });
});
const filtered = computed(() => !!state.query.trim() || filtersTracks(state));
const unread = computed(() => entries.value.filter((entry) => !entry.tracks));
const tunings = computed(() => {
    const found = tuningsOf(inView.value, state.instrument);
    // Keep the chosen one visible even when the instrument does not have it
    return state.tuning && !state.custom && !found.includes(state.tuning) ? [...found, state.tuning] : found;
});
const headings = { all: "All tabs", recent: "Recent", favorites: "Favorites", created: "My creations", trash: "Trash", artist, list: "" };
const heading = computed(() => view === "list" ? currentList.value?.name ?? "List unavailable" : headings[view]);
const counts = computed(() => ({
    recent: entries.value.filter((entry) => entry.lastAccessAt).length,
    favorites: entries.value.filter((entry) => entry.fav).length,
    created: entries.value.filter((entry) => entry.created).length,
}));

watch(() => [state.query, state.instrument, state.tuning, state.level, state.sort], () => state.limit = PAGE);

function clearFilters() {
    Object.assign(state, noFilters, { custom: false });
}

const customNotes = computed(() => state.tuning.split(",").map(Number));
function chooseTuning(value: string) {
    state.custom = value === "custom";
    // Start from the tuning that was chosen, or from the standard one
    if (!state.custom) state.tuning = value;
    else if (!state.tuning) state.tuning = standardTunings[state.instrument === "bass" ? 4 : 6].join();
}
function setString(index: number, note: string) {
    state.tuning = customNotes.value.map((current, i) => i === index ? Number(note) : current).join();
}
function stringName(index: number) {
    const number = index + 1;
    return "String " + number + (index === 0 ? " (highest)" : number === customNotes.value.length ? " (lowest)" : "");
}

function toEntry({ id, data, createdAt, lastAccessAt }: Song): Entry {
    const { title, artist, folder, arrangement = "", fav = false, created = false, content, tracks, score } = data!;
    const entry = { id, title, artist, folder, arrangement, fav, created, content, tracks, createdAt, lastAccessAt, originalFilename: score.filename };
    return { ...entry, text: searchText(entry) };
}

async function refresh() {
    try {
        const [songs, trashed, saved] = await Promise.all([list(), listTrash(), listLists()]);
        entries.value = songs.filter((song) => song.data).map(toEntry);
        deleted.value = trashed.map(toEntry);
        lists.value = saved;
        ready.value = true;
    } catch (error) {
        generalError(error);
    }
}

/** Every change is saved whole or not at all, and the page always shows what is saved. */
async function run(failure: string, action: () => Promise<unknown>, success = "") {
    try {
        await action();
        if (success) successMessage(success);
        return true;
    } catch (error) {
        generalError(new Error(`${failure} Nothing was changed. ${error instanceof Error ? error.message : ""}`));
        return false;
    } finally {
        await refresh();
    }
}

const nameOf = (entry: Entry) => [entry.title, entry.arrangement].filter(Boolean).join(" · ");

function toggleFav(entry: Entry) {
    return run(`Could not update “${nameOf(entry)}”.`, () => editSong(entry.id, (data) => data.fav = !entry.fav));
}

function remove(entry: Entry) {
    const affected = lists.value.filter(({ songs }) => songs.includes(entry.id)).map(({ name }) => name);
    const question = [
        `Move “${nameOf(entry)}” to the trash?`,
        affected.length ? "It will leave these lists: " + affected.join(", ") : "",
        "You can restore it from the trash.",
    ].filter(Boolean).join("\n");
    if (confirm(question)) run(`Could not delete “${nameOf(entry)}”.`, () => deleteSong(entry.id), "Moved to the trash");
}

function purge(entry: Entry) {
    if (confirm(`Delete “${nameOf(entry)}” and its audio permanently? This cannot be undone.`)) {
        run(`Could not delete “${nameOf(entry)}”.`, () => purgeSongs([entry.id]));
    }
}

function duplicate(entry: Entry) {
    run(`Could not duplicate “${nameOf(entry)}”.`, () => duplicateSong(entry.id), "Duplicated as an independent arrangement");
}

// It brings the code of the score, which the library does not need
const ExportDialog = defineAsyncComponent(() => import("../components/ExportDialog.vue"));
const exporting = ref("");

function download(entry: Entry, project: boolean) {
    exportSong(entry.id, project).catch(generalError);
}

const newList = ref("");
async function addList() {
    if (await run("Could not create the list.", () => createList(newList.value))) newList.value = "";
}

const renaming = ref<string | null>(null);
async function rename() {
    if (await run(`Could not rename “${heading.value}”.`, () => renameList(listId, renaming.value!))) renaming.value = null;
}

async function removeList() {
    const { name } = currentList.value!;
    const count = listEntries(currentList.value!).length;
    if (!confirm(`Delete the list “${name}”? It has ${count} ${count === 1 ? "reference" : "references"}. The tabs stay in the library.`)) return;
    if (await run(`Could not delete “${name}”.`, () => deleteList(listId))) router.push("/");
}

function moveCurrentList(offset: number) {
    run(`Could not move “${heading.value}”.`, () => moveList(listId, offset));
}

function removeFromList(entry: Entry) {
    run(`Could not remove “${nameOf(entry)}” from “${heading.value}”.`, () => setInList(listId, entry.id, false));
}

function moveEntry(entry: Entry, offset: number) {
    // The neighbor on screen, because a reference to a song in the trash is not shown
    const target = inView.value[inView.value.indexOf(entry) + offset];
    if (target) run(`Could not move “${nameOf(entry)}” in “${heading.value}”.`, () => moveInList(listId, entry.id, target.id));
}

const listDialog = ref<HTMLDialogElement>();
const choosing = shallowRef<Entry>();
function chooseLists(entry: Entry) {
    choosing.value = entry;
    listDialog.value!.showModal();
}
async function toggleInList(target: SongList, event: Event) {
    const box = event.target as HTMLInputElement;
    const entry = choosing.value!;
    const saved = await run(
        `Could not ${box.checked ? "add" : "remove"} “${nameOf(entry)}” ${box.checked ? "to" : "from"} “${target.name}”.`,
        () => setInList(target.id, entry.id, box.checked),
    );
    if (!saved) box.checked = !box.checked;
}

const reading = ref(0);
async function readTracks() {
    const { catalogSong } = await import("../import-tab.ts");
    const pending = unread.value;
    reading.value = pending.length;
    for (const entry of pending) {
        await catalogSong(entry.id).catch((error) => generalError(new Error(`${nameOf(entry)}: ${error.message}`)));
        reading.value--;
    }
    await refresh();
}

const uploadDialog = ref<HTMLDialogElement>();
const selected = ref<string[]>([]);
const uploading = ref(false);
async function uploadLocal() {
    uploading.value = true;
    try {
        await importGuests(selected.value);
        selected.value = [];
        uploadDialog.value!.close();
    } catch (error) {
        generalError(error);
    } finally {
        uploading.value = false;
    }
}

onMounted(async () => {
    changed.addEventListener("refresh", refresh);
    window.addEventListener("pagehide", saveState);
    const { scroll } = state;
    await refresh();
    await nextTick();
    window.scrollTo(0, scroll);
    void keepShell();
});
onBeforeUnmount(() => {
    changed.removeEventListener("refresh", refresh);
    window.removeEventListener("pagehide", saveState);
    stopSaving();
});
</script>

<template>
    <div class="library">
        <dialog ref="uploadDialog" class="rounded border p-4">
            <h4>Move local songs to {{ cloud.email }}</h4>
            <p>Selected songs and their audio will sync with this account.</p>
            <div class="mb-3" v-for="song in cloud.guests" :key="song.id">
                <label class="d-flex gap-2">
                    <input type="checkbox" v-model="selected" :value="song.id">
                    {{ [song.data!.title, song.data!.arrangement, song.data!.artist].filter(Boolean).join(" · ") }}
                </label>
            </div>
            <div class="d-flex gap-2">
                <button class="btn btn-secondary" @click="uploadDialog!.close()" :disabled="uploading">Cancel</button>
                <button class="btn btn-primary" @click="uploadLocal" :disabled="uploading || !selected.length">Move and sync ({{ selected.length }})</button>
            </div>
        </dialog>

        <div class="columns" v-if="ready">
            <nav aria-label="Library">
                <div class="location">{{ cloud.connected ? cloud.email : "Local library · This browser" }}</div>
                <button v-if="cloud.guests.length" class="btn btn-primary mb-3" @click="uploadDialog!.showModal()">Upload local songs ({{ cloud.guests.length }})</button>
                <router-link to="/"><font-awesome-icon icon="folder" /> All tabs <span>{{ entries.length }}</span></router-link>
                <router-link to="/recent"><font-awesome-icon icon="clock" /> Recent <span>{{ counts.recent }}</span></router-link>
                <router-link to="/favorites"><font-awesome-icon icon="star" /> Favorites <span>{{ counts.favorites }}</span></router-link>
                <router-link to="/created"><font-awesome-icon icon="music" /> My creations <span>{{ counts.created }}</span></router-link>
                <router-link to="/trash"><font-awesome-icon icon="trash" /> Trash <span>{{ deleted.length }}</span></router-link>
                <h2>Lists</h2>
                <router-link v-for="item in lists" :key="item.id" class="list-link"
                    :to="`/list/${item.id}`"><font-awesome-icon icon="list" /> {{ item.name }} <span>{{ listEntries(item).length }}</span></router-link>
                <form class="input-group input-group-sm mt-2" @submit.prevent="addList">
                    <input v-model="newList" class="form-control" placeholder="New list" aria-label="New list name" maxlength="512">
                    <button class="btn btn-outline-secondary" :disabled="!newList.trim()">Create</button>
                </form>
            </nav>

            <main class="home-col-tablist">
                <div class="d-flex flex-wrap align-items-center gap-2 mb-3">
                    <form v-if="renaming !== null" class="d-flex gap-2" @submit.prevent="rename">
                        <input v-model="renaming" class="form-control" aria-label="List name" maxlength="512">
                        <button class="btn btn-primary" :disabled="!renaming.trim()">Save</button>
                        <button class="btn btn-secondary" type="button" @click="renaming = null">Cancel</button>
                    </form>
                    <template v-else>
                        <h1>{{ heading }}</h1>
                        <template v-if="currentList">
                            <button class="btn btn-sm btn-outline-secondary" @click="renaming = currentList.name">Rename list</button>
                            <button class="btn btn-sm btn-outline-secondary" :disabled="lists[0] === currentList" @click="moveCurrentList(-1)">Move list up</button>
                            <button class="btn btn-sm btn-outline-secondary" :disabled="lists[lists.length - 1] === currentList" @click="moveCurrentList(1)">Move list down</button>
                            <button class="btn btn-sm btn-outline-danger" @click="removeList">Delete list</button>
                        </template>
                    </template>
                </div>

                <search class="filters">
                    <div class="query">
                        <font-awesome-icon icon="magnifying-glass" />
                        <input
                            v-model="state.query"
                            type="search"
                            class="form-control search-input"
                            placeholder="Search by title, artist, arrangement or folder..."
                            aria-label="Search tabs"
                        >
                    </div>
                    <select v-model="state.instrument" class="form-select" aria-label="Instrument">
                        <option value="">Any instrument</option>
                        <option v-for="name in families" :key="name" :value="name">{{ name[0].toUpperCase() + name.slice(1) }}</option>
                    </select>
                    <select :value='state.custom ? "custom" : state.tuning' class="form-select" aria-label="Tuning" @change="chooseTuning(($event.target as HTMLSelectElement).value)">
                        <option value="">Any tuning</option>
                        <option v-for="tuning in tunings" :key="tuning" :value="tuning">{{ tuningLabel(tuning.split(",").map(Number)) }}</option>
                        <option value="custom">Custom tuning…</option>
                    </select>
                    <select v-model="state.level" class="form-select" aria-label="Level">
                        <option value="">Any level</option>
                        <option v-for="level in levels" :key="level" :value="level">{{ level[0].toUpperCase() + level.slice(1) }}</option>
                        <option value="unknown">Level unknown</option>
                    </select>
                    <select v-model="state.sort" class="form-select" aria-label="Sort by">
                        <option v-if='view === "list"' value="list">List order</option>
                        <option v-for="(name, key) in sorts" :key="key" :value="key">{{ name }}</option>
                    </select>
                </search>

                <fieldset v-if="state.custom" class="custom-tuning">
                    <legend>Custom tuning, from the lowest string to the highest</legend>
                    <label>
                        Strings
                        <select class="form-select form-select-sm" :value="customNotes.length" @change="state.tuning = standardTunings[Number(($event.target as HTMLSelectElement).value)].join()">
                            <option v-for="count in Object.keys(standardTunings)" :key="count">{{ count }}</option>
                        </select>
                    </label>
                    <label v-for="index in customNotes.map((_, i) => i).reverse()" :key="index">
                        {{ stringName(index) }}
                        <select class="form-select form-select-sm" :value="customNotes[index]" @change="setString(index, ($event.target as HTMLSelectElement).value)">
                            <option v-for="note in 61" :key="note" :value="note + 11">{{ noteName(note + 11) }}</option>
                        </select>
                    </label>
                </fieldset>

                <div v-if="unread.length && view !== 'trash'" class="alert alert-info d-flex flex-wrap align-items-center gap-2 my-2">
                    {{ unread.length }} {{ unread.length === 1 ? "tab has" : "tabs have" }} not been read yet, so the filters do not find {{ unread.length === 1 ? "it" : "them" }}.
                    <button class="btn btn-sm btn-primary" :disabled="reading > 0" @click="readTracks">{{ reading ? `Reading… ${reading} left` : "Read tracks" }}</button>
                </div>

                <div class="result-count d-flex align-items-center gap-2" role="status">
                    {{ filtered ? `${results.length} of ${inView.length}` : `Total Tabs: ${inView.length}` }}
                    <button v-if="filtered" class="btn btn-sm btn-outline-secondary" @click="clearFilters">Clear filters</button>
                </div>

                <ul class="songs">
                    <template v-for='{ entry, heading: folder, matches } in rows' :key="entry.id">
                        <li v-if="folder" class="folder">
                            <h2>{{ folder }}</h2>
                        </li>
                        <SongRow :entry="entry" :matches="matches" @fav="toggleFav(entry)">
                            <template v-if='view === "trash"'>
                                <button class="btn btn-sm btn-primary" @click="run(`Could not restore “${nameOf(entry)}”.`, () => restoreSong(entry.id), 'Restored')">Restore</button>
                                <button class="btn btn-sm btn-danger" @click="purge(entry)">Delete permanently</button>
                            </template>
                            <template v-else>
                                <template v-if='view === "list"'>
                                    <template v-if='state.sort === "list" && !filtered'>
                                        <button class="btn btn-sm btn-outline-secondary" :disabled="inView[0] === entry" @click="moveEntry(entry, -1)" aria-label="Move up">↑</button>
                                        <button class="btn btn-sm btn-outline-secondary" :disabled="inView[inView.length - 1] === entry" @click="moveEntry(entry, 1)" aria-label="Move down">↓</button>
                                    </template>
                                    <button class="btn btn-sm btn-outline-secondary" @click="removeFromList(entry)">Remove</button>
                                </template>
                                <button class="btn btn-sm btn-outline-secondary" @click="chooseLists(entry)">Lists…</button>
                                <button class="btn btn-sm btn-outline-secondary" @click="duplicate(entry)">Duplicate</button>
                                <button class="btn btn-sm btn-outline-secondary" @click="download(entry, false)"
                                    title="Export original score">{{ entry.originalFilename.split(".").pop()!.toUpperCase() }}</button>
                                <button class="btn btn-sm btn-outline-secondary" @click="download(entry, true)" title="Export song with media and settings">GPC</button>
                                <button class="btn btn-sm btn-outline-secondary" @click="exporting = entry.id">Export…</button>
                                <router-link class="btn btn-sm btn-secondary" :to="`/tab/${entry.id}/edit/info`" aria-label="Edit">
                                    <font-awesome-icon icon="pen" />
                                </router-link>
                                <button class="btn btn-sm btn-danger" @click="remove(entry)" aria-label="Delete"><font-awesome-icon icon="trash" /></button>
                            </template>
                        </SongRow>
                    </template>
                </ul>

                <button v-if="results.length > state.limit" class="btn btn-outline-secondary w-100 my-3" @click="state.limit += PAGE">
                    Show {{ Math.min(PAGE, results.length - state.limit) }} more
                </button>

                <div v-if="!results.length" class="empty-state text-center py-5">
                    <div class="empty-mark">
                        <font-awesome-icon :icon="filtered ? 'magnifying-glass' : 'music'" />
                    </div>
                    <h2>{{ filtered ? "No tabs match these filters" : "Nothing here yet" }}</h2>
                    <p v-if="!filtered && view !== 'trash'" class="text-muted">Drop a tab file here to open it.</p>
                    <router-link v-if='view !== "trash"' to="/new-tab" class="btn btn-primary">Create or import a tab</router-link>
                </div>
            </main>
        </div>

        <dialog ref="listDialog" class="rounded border p-4" aria-labelledby="list-dialog-title">
            <h4 id="list-dialog-title">Lists with {{ choosing && nameOf(choosing) }}</h4>
            <p v-if="!lists.length">There are no lists yet.</p>
            <label v-for="item in lists" :key="item.id" class="d-flex gap-2 mb-2">
                <input type="checkbox" :checked="!!choosing && item.songs.includes(choosing.id)" @change="toggleInList(item, $event)">
                {{ item.name }}
            </label>
            <form class="input-group my-3" @submit.prevent="addList">
                <input v-model="newList" class="form-control" placeholder="New list" aria-label="Name of a new list" maxlength="512">
                <button class="btn btn-outline-secondary" :disabled="!newList.trim()">Create</button>
            </form>
            <button class="btn btn-primary" @click="listDialog!.close()">Done</button>
        </dialog>
        <ExportDialog v-if="exporting" :id="exporting" @close="exporting = ''" />
    </div>
</template>

<style scoped lang="scss">
.library {
    max-width: 1368px;
    margin: auto;
    padding: 0 24px;
}

.columns {
    display: grid;
    grid-template-columns: 220px minmax(0, 1fr);
    gap: clamp(24px, 4vw, 60px);
    align-items: start;
}

nav {
    position: sticky;
    top: 20px;
    max-height: calc(100dvh - 40px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;

    a {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 11px 14px;
        border-radius: 10px;
        color: var(--muted);
        font-weight: 500;
        overflow-wrap: anywhere;

        svg {
            width: 16px;
            flex-shrink: 0;
        }
        span {
            margin-left: auto;
            font-size: .82rem;
        }
        &:hover {
            background: var(--surface);
            color: var(--ink);
        }
        &.router-link-exact-active {
            background: var(--soft-accent);
            color: var(--accent);
        }
    }

    h2,
    .location {
        color: var(--muted);
        margin: 24px 12px 8px;
        font-size: .83rem;
        letter-spacing: .01em;
        overflow-wrap: anywhere;
    }

    .location {
        margin-top: 8px;
    }
}

h1 {
    margin: 0 16px 0 0;
}

.filters {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
    margin-top: 21px;

    .query {
        position: relative;
        grid-column: 1 / -1;
        svg {
            position: absolute;
            left: 18px;
            top: 17px;
            color: var(--muted);
        }
        input {
            padding: 14px 16px 14px 46px;
        }
    }

    select {
        font-size: .88rem;
    }
}

.custom-tuning {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    margin-top: 16px;
    legend {
        font-size: 1rem;
    }
    label {
        font-size: 13px;
    }
}

.result-count {
    min-height: 48px;
    margin-top: 12px;
    color: var(--muted);
    font-size: .86rem;
}

.songs {
    margin: 0;
    padding: 0;
    list-style: none;
}
.folder h2 {
    margin: 20px 0 10px;
    font-size: 1rem;
}

.empty-state {
    background: var(--surface);
    border: 1px dashed #424752;
    border-radius: 18px;
    padding: 20px;
}

.empty-mark {
    display: grid;
    place-items: center;
    width: 60px;
    height: 60px;
    border-radius: 18px;
    background: var(--soft-accent);
    color: var(--accent);
    font-size: 1.5rem;
    margin: 0 auto 20px;
}

@media (max-width: 980px) {
    .filters {
        grid-template-columns: repeat(2, minmax(0, 1fr));
    }
}

@media (max-width: 768px) {
    .library {
        padding: 0 16px;
    }
    .columns {
        grid-template-columns: minmax(0, 1fr);
    }
    nav {
        position: static;
        max-height: none;
        flex-flow: row wrap;
        a {
            padding: 8px;
            font-size: .85rem;
            gap: 6px;
        }
        .location,
        h2,
        form {
            width: 100%;
            margin: 0;
        }
    }
}
</style>
