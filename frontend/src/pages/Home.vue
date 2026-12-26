<script>
import { defineComponent } from "vue";
import { notify } from "@kyvg/vue3-notification";
import { baseURL, getSetting, generalError } from "../app.js";
import { isLoggedIn } from "../auth-client.js";
import { changed, deleteSong, list, serverMode } from "../library/store.ts";
import { cloud, importGuests } from "../library/cloud.ts";
import TabItem from "../components/TabItem.vue";

export default defineComponent({
    components: {
        TabItem,
    },

    data() {
        return {
            tabList: [],
            ready: false,
            isLoggedIn: false,
            searchQuery: "",
            setting: {},
            recentLimit: 20, cloud, serverMode, selected: [], uploading: false,
        };
    },

    async mounted() {
        this.isLoggedIn = await isLoggedIn();
        this.setting = getSetting();

        if (!this.isLoggedIn) {
            this.$router.push("/login");
            return;
        }

        if (!serverMode) {
            changed.addEventListener("refresh", this.refresh);
            await this.refresh();
            return;
        }
        try {
            const res = await fetch(baseURL + "/api/tabs", { credentials: "include" });
            const data = await res.json();
            // The API can return { ok: false } without a tabs array (e.g. an
            // expired session), so guard against assigning undefined.
            this.tabList = Array.isArray(data.tabs) ? data.tabs : [];
            this.ready = true;

            await this.$nextTick();
            this.$refs.searchInput?.focus();
        } catch (error) {
            notify({
                text: error.message,
                type: "error",
            });
        }
    },

    beforeUnmount() {
        changed.removeEventListener("refresh", this.refresh);
    },
    computed: {
        filteredTabList() {
            if (!this.searchQuery.trim()) return this.tabList;

            const query = this.searchQuery.trim().toLowerCase();

            return this.tabList.filter((tab) => {
                const title = (tab.title || "").toLowerCase();
                const artist = (tab.artist || "").toLowerCase();
                return title.includes(query) || artist.includes(query) || tab.folder?.some(name => name.toLowerCase().includes(query));
            });
        },

        favoritedTabs() {
            return this.tabList.filter((tab) => tab.fav);
        },

        // Tabs the user opened most recently (tracked via lastAccessAt in KV).
        recentTabs() {
            const opened = this.tabList
                .filter((tab) => tab.lastAccessAt)
                .sort((a, b) => new Date(b.lastAccessAt).getTime() - new Date(a.lastAccessAt).getTime());
            return opened.slice(0, this.recentLimit);
        },

        groupedTabs() {
            const groups = new Map();

            for (const tab of this.filteredTabList) {
                const folder = tab.folder ?? [tab.artist.trim() || "Unknown Artist"];

                const key = JSON.stringify(folder.map(name => name.toLowerCase()));
                if (!groups.has(key)) {
                    groups.set(key, { key, folder, tabs: [] });
                }
                groups.get(key).tabs.push(tab);
            }

            // Sort folders alphabetically
            const sortedFolders = [...groups.values()].sort((a, b) => a.folder.join(" / ").localeCompare(b.folder.join(" / ")));

            // Sort songs alphabetically inside each folder
            sortedFolders.forEach((group) => {
                group.tabs.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
            });

            return sortedFolders;
        },
    },

    methods: {
        async refresh() {
            try {
                const songs = await list();
                this.tabList = songs.filter(song => song.data).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                    .map(({ id, data, lastAccessAt }) => ({
                        id, title: data.title, artist: data.artist, folder: data.folder, fav: data.fav, originalFilename: data.score.filename, lastAccessAt,
                    }));
                this.ready = true;
            } catch (error) {
                generalError(error);
            }
        },
        async uploadLocal() {
            this.uploading = true;
            try {
                await importGuests(this.selected);
                this.selected = [];
                this.$refs.uploadDialog.close();
            } catch (error) {
                generalError(error);
            } finally {
                this.uploading = false;
            }
        },
        handleFavToggled() {
            // Force re-render by creating a new array reference
            this.tabList = [...this.tabList];
        },

        async deleteTab(id, title, artist) {
            if (!confirm(`Are you sure you want to delete ${artist} - ${title}?`)) return;

            try {
                if (!serverMode) {
                    await deleteSong(id);
                    this.tabList = this.tabList.filter(tab => tab.id !== id);
                    return;
                }
                const res = await fetch(baseURL + `/api/tab/${id}`, {
                    method: "DELETE",
                    credentials: "include",
                });

                if (res.status === 200) {
                    this.tabList = this.tabList.filter((tab) => tab.id !== id);

                    notify({
                        text: "Tab deleted successfully",
                        type: "success",
                    });
                } else {
                    const data = await res.json();
                    throw new Error(data.message || "Failed to delete tab");
                }
            } catch (error) {
                notify({
                    text: error.message,
                    type: "error",
                });
            }
        },
    },
});
</script>

<template>
    <div class="container-fluid home-container">
        <div class="d-flex align-items-center gap-3 mb-3 ms-3" v-if="!serverMode">
            <span>{{ cloud.connected ? cloud.email : "Local library · This browser" }}</span>
            <button v-if="cloud.guests.length" class="btn btn-primary" @click="$refs.uploadDialog.showModal()">Upload local songs ({{ cloud.guests.length }})</button>
            <dialog ref="uploadDialog" class="rounded border p-4">
                <h4>Move local songs to {{ cloud.email }}</h4>
                <p>Selected songs and their audio will sync with this account.</p>
                <div class="mb-3" v-for="song in cloud.guests" :key="song.id">
                    <label class="d-flex gap-2">
                        <input type="checkbox" v-model="selected" :value="song.id">
                        {{ song.data.title }} · {{ song.data.artist }}
                    </label>
                </div>
                <div class="d-flex gap-2">
                    <button class="btn btn-secondary" @click="$refs.uploadDialog.close()" :disabled="uploading">Cancel</button>
                    <button class="btn btn-primary" @click="uploadLocal" :disabled="uploading || !selected.length">Move and sync ({{ selected.length }})</button>
                </div>
            </dialog>
        </div>
        <router-link to="/new-tab" class="drop-hint" v-if="ready">
            Drop a Guitar Pro {{ serverMode ? "" : "or GPC" }} file anywhere to open it, or click to choose one
        </router-link>

        <div class="row" v-if="ready">
            <!-- Column 1: Tab List with search -->
            <div class="col-md-12 col-lg-4 order-3 order-lg-0 home-col-tablist">
                <div class="search-section mb-3 pe-3 ps-3">
                    <div class="input-group">
                        <span class="input-group-text">
                            <font-awesome-icon icon="magnifying-glass" />
                        </span>

                        <input
                            type="text"
                            class="form-control search-input"
                            v-model="searchQuery"
                            placeholder="Search by title, artist or folder..."
                            ref="searchInput"
                            aria-label="Search tabs"
                        />

                        <button
                            class="input-group-text bg-transparent border-0 cursor-pointer"
                            type="button"
                            @click='searchQuery = ""'
                            v-if="searchQuery"
                            aria-label="Clear search"
                        >
                            ✕
                        </button>
                    </div>
                </div>

                <div class="mb-2 ms-3">
                    Total Tabs: {{ tabList.length }}
                    <span v-if="searchQuery" class="text-muted">
                        ({{ filteredTabList.length }} shown)
                    </span>
                </div>

                <template v-if="this.setting.groupByArtist && groupedTabs">
                    <div v-for="group in groupedTabs" :key="group.key" class="mb-4 ms-3">
                        <h4>{{ group.folder.join(" / ") || "Unfiled" }}</h4>

                        <TabItem
                            v-for="tab in group.tabs"
                            :key="tab.id"
                            :tab="tab"
                            :show-artist="!serverMode"
                            @delete="deleteTab"
                            @favToggled="handleFavToggled"
                        />
                    </div>
                </template>

                <template v-else>
                    <TabItem
                        v-for="tab in filteredTabList"
                        :key="tab.id"
                        :tab="tab"
                        :show-artist="true"
                        @delete="deleteTab"
                        @favToggled="handleFavToggled"
                    />
                </template>

                <div
                    v-if="filteredTabList.length === 0 && searchQuery"
                    class="empty-state text-center py-5 mb-4 fs-5"
                >
                    <p class="text-muted">No tabs found for "{{ searchQuery }}"</p>

                    <button class="btn btn-sm btn-outline-secondary" @click='searchQuery = ""'>
                        Clear search
                    </button>
                </div>
            </div>

            <!-- Column 2: Recent Tabs -->
            <div class="col-md-12 col-lg-4 order-1 order-lg-0 box box-left">
                <div class="ms-3 mb-2">
                    <h4>Recent Tabs</h4>
                </div>

                <div v-if="recentTabs.length === 0" class="empty-msg">
                    No Recent Tabs
                </div>

                <TabItem
                    v-for="tab in recentTabs"
                    :key="`recent-${tab.id}`"
                    :tab="tab"
                    :show-artist="true"
                    @delete="deleteTab"
                    @favToggled="handleFavToggled"
                />
            </div>

            <!-- Column 3: Fav Tabs -->
            <div class="col-md-12 col-lg-4 order-2 order-lg-0 box box-right">
                <div class="ms-3 mb-2">
                    <h4>Favorite Tabs</h4>
                </div>

                <div v-if="favoritedTabs.length === 0" class="empty-msg">
                    No Favorite Tabs
                </div>

                <TabItem
                    v-for="tab in favoritedTabs"
                    :key="`fav-${tab.id}`"
                    :tab="tab"
                    :show-artist="true"
                    @delete="deleteTab"
                    @favToggled="handleFavToggled"
                />
            </div>
        </div>
    </div>
</template>

<style scoped lang="scss">
@import "../styles/vars.scss";

.drop-hint {
    display: block;
    margin: 0 12px 20px;
    padding: 20px;
    text-align: center;
    border: 2px dashed currentColor;
    border-radius: 25px;
    color: $color2-dark;
}

.artist-group {
    h3 {
        margin-bottom: 8px;
        margin-top: 20px;
    }
}

h4 {
    color: $color2-dark;
}

.box {
    background-color: rgba(0, 0, 0, 0.16);
    padding: 25px;

    // Not Mobile
    .desktop & {
        position: sticky;
        top: 20px;
        align-self: flex-start;
        height: calc(100vh - 160px);
        overflow-y: auto;

        &.box-left {
            border-radius: 25px 0 0 25px;
            border-right: 1px solid rgba(255, 255, 255, 0.04);
        }

        &.box-right {
            border-radius: 0 25px 25px 0;
        }
    }

    .mobile & {
        margin-bottom: 25px;
    }
}

.empty-msg {
    text-align: center;
    color: $color2-dark;
    font-size: 1.1rem;
    margin-top: 20px;
}

.desktop .home-container {
    padding-right: 26px;
}
</style>
