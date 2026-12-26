<script>
import { defineComponent } from "vue";
import { notify } from "@kyvg/vue3-notification";
import { baseURL, getSetting } from "../app.js";
import { isLoggedIn } from "../auth-client.js";
import { normalize } from "../library/catalog.ts";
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
            recentLimit: 20,
        };
    },

    async mounted() {
        this.isLoggedIn = await isLoggedIn();
        this.setting = getSetting();

        if (!this.isLoggedIn) {
            this.$router.push("/login");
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

    computed: {
        filteredTabList() {
            if (!this.searchQuery.trim()) return this.tabList;

            const query = normalize(this.searchQuery);

            return this.tabList.filter((tab) => normalize(tab.title || "").includes(query) || normalize(tab.artist || "").includes(query));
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
                const folder = [tab.artist.trim() || "Unknown Artist"];

                const key = JSON.stringify(folder.map((name) => name.toLowerCase()));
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
        handleFavToggled() {
            // Force re-render by creating a new array reference
            this.tabList = [...this.tabList];
        },

        async deleteTab(id, title, artist) {
            if (!confirm(`Are you sure you want to delete ${artist} - ${title}?`)) return;

            try {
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
        <router-link to="/new-tab" class="drop-hint" v-if="ready">
            <font-awesome-icon icon="file-arrow-up" /> Drop a Guitar Pro file anywhere to open it, or click to choose one
        </router-link>

        <div class="row" v-if="ready">
            <!-- Column 1: Tab List with search -->
            <div class="col-md-12 col-lg-6 home-col-tablist">
                <div class="search-section mb-3 pe-3 ps-3">
                    <div class="input-group">
                        <span class="input-group-text">
                            <font-awesome-icon icon="magnifying-glass" />
                        </span>

                        <input
                            type="text"
                            class="form-control search-input"
                            v-model="searchQuery"
                            placeholder="Search by title or artist..."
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
                            :show-artist="false"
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
            <div class="col-md-6 col-lg-3 box box-left">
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
            <div class="col-md-6 col-lg-3 box box-right">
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
.home-container {
    max-width: 1368px;
    padding: 0 24px;
}
.row {
    --bs-gutter-x: 1.25rem;
    --bs-gutter-y: 1.25rem;
}
.row > div {
    padding: 22px 10px;
    background: var(--surface);
    border: 1px solid var(--edge);
    border-radius: 16px;
    min-width: 0;
    background-clip: padding-box;
}

.drop-hint {
    display: block;
    margin-bottom: 20px;
    padding: 18px;
    text-align: center;
    border: 1px dashed #5e5346;
    border-radius: 12px;
    color: var(--accent);
    background: var(--soft-accent);
    svg {
        margin-right: 8px;
    }
}

h4 {
    font-size: 1.2rem;
    margin-bottom: 20px;
}
.empty-msg {
    margin: 22px 16px;
    color: var(--muted);
}
@media (min-width: 992px) {
    .row {
        display: grid;
        grid-template-columns: minmax(0, 2fr) repeat(2, minmax(0, 1fr));
        gap: 16px;
        margin: 0;
    }
    .row > div {
        width: 100%;
        margin: 0;
    }
    .box {
        position: sticky;
        top: 20px;
        align-self: start;
        max-height: calc(100dvh - 40px);
        overflow: auto;
    }
}
</style>
