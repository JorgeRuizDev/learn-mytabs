<script>
import { defineComponent } from "vue";
import Vue3Dropzone from "@jaxtheprime/vue3-dropzone";
import "@jaxtheprime/vue3-dropzone/dist/style.css";
import { notify } from "@kyvg/vue3-notification";
import { baseURL, generalError } from "../app.js";
import { blankTracks } from "../library/catalog.ts";
import { createTab, importFormats, importTabs } from "../import-tab.ts";
import { serverMode } from "../library/store.ts";

export default defineComponent({
    components: { Vue3Dropzone },
    data() {
        return {
            files: [],
            supportedFormatCommaString: importFormats,
            isUploading: false,
            serverMode,
            blankTracks,
            blank: { title: "", artist: "", numerator: 4, denominator: 4, tempo: 120, track: "guitar" },
            arrangement: "",
        };
    },
    methods: {
        async upload() {
            if (this.files.length === 0) {
                notify({ text: "Please select at least one file to upload", type: "error" });
                return;
            }

            this.isUploading = true;

            const firstId = await importTabs(this.files.map((f) => f.file));
            if (firstId) {
                this.$router.push(`/tab/${firstId}`);
            }

            // Reset Dropzone
            this.isUploading = false;
        },
        dropzoneError(err) {
            console.log(err);
            notify({ text: err.type || "Dropzone error", type: "error" });
        },

        async createBlank() {
            this.isUploading = true;
            try {
                const blank = { ...this.blank, title: this.blank.title.trim() };
                this.$router.push(`/tab/${await createTab(blank, this.arrangement)}`);
            } catch (e) {
                generalError(e);
            } finally {
                this.isUploading = false;
            }
        },

        async createEmpty(type) {
            this.isUploading = true;
            try {
                const res = await fetch(baseURL + `/api/new-tab/template/${type}`, {
                    method: "POST",
                    credentials: "include",
                });

                if (!res.ok) {
                    const err = await res.json().catch(() => ({}));
                    throw new Error(err.msg || "Failed to create tab from template");
                }

                const data = await res.json();
                notify({ text: `Created ${type} tab`, type: "success" });
                if (data.id) {
                    this.$router.push(`/tab/${data.id}`);
                }
            } catch (e) {
                notify({ text: e.message || "Unknown error", type: "error" });
            } finally {
                this.isUploading = false;
            }
        },
    },
});
</script>

<template>
    <div class="container my-container">
        <h1 class="mb-4">Import tabs</h1>

        <Vue3Dropzone
            v-model="files"
            :maxFileSize="500"
            :multiple="true"
            :maxFiles="10"
            @error="dropzoneError"
        >
            <template #placeholder-img>
                <font-awesome-icon class="upload-mark" icon="file-arrow-up" />
            </template>
            <template #title>Drop your tabs here</template>
            <template #description>Supports {{ supportedFormatCommaString }}</template>
        </Vue3Dropzone>

        <button
            @click="upload"
            class="btn btn-primary w-100 mt-4"
            :disabled="isUploading"
        >
            {{ isUploading ? "Importing..." : "Import" }}
        </button>

        <form v-if="!serverMode" class="mt-5 pt-4 border-top" @submit.prevent="createBlank">
            <h2 class="h4 mb-3">Create a blank tab</h2>
            <div class="row g-3">
                <label class="col-md-6">Title<input v-model="blank.title" class="form-control" required pattern=".*\S.*" maxlength="512"></label>
                <label class="col-md-6">Artist (optional)<input v-model="blank.artist" class="form-control" maxlength="512"></label>
                <label class="col-md-6">Arrangement name (optional)<input v-model="arrangement" class="form-control" maxlength="512" placeholder="Study, live, easy..."></label>
                <label class="col-md-6">
                    First track
                    <select v-model="blank.track" class="form-select">
                        <option v-for="(track, key) in blankTracks" :key="key" :value="key">{{ track.name }}</option>
                    </select>
                </label>
                <label class="col-sm-4">Beats per bar<input v-model.number="blank.numerator" type="number" class="form-control" required min="1" max="32"></label>
                <label class="col-sm-4">
                    Beat value
                    <select v-model.number="blank.denominator" class="form-select">
                        <option v-for="value in [2, 4, 8, 16]" :key="value" :value="value">1/{{ value }}</option>
                    </select>
                </label>
                <label class="col-sm-4">Tempo (BPM)<input v-model.number="blank.tempo" type="number" class="form-control" required min="20" max="400"></label>
            </div>
            <div class="mt-3 d-flex gap-2">
                <button class="btn btn-primary" :disabled="isUploading">{{ isUploading ? "Creating..." : "Create" }}</button>
                <router-link to="/" class="btn btn-secondary">Cancel</router-link>
            </div>
        </form>

        <ul v-else class="blank-tabs mt-4">
            <li>
                <a href="#" @click.prevent='createEmpty("bass")' class="me-3">Create Empty Bass Tab</a>
            </li>
            <li>
                <a href="#" @click.prevent='createEmpty("guitar")'>Create Empty Guitar Tab</a>
            </li>
        </ul>

        <h4 class="mt-5">Free Resources</h4>

        <ul class="free-resources">
            <li><a href="https://www.ultimate-guitar.com/" target="_blank" rel="noopener">Ultimate Guitar</a><br />Some free tabs in *.gp format</li>
            <li><a href="https://www.911tabs.com/" target="_blank" rel="noopener">911Tabs</a><br />Search engine for tabs</li>
            <li>
                <a href="https://musescore.com/sheetmusic?instrument=72%2C73&recording_type=free-download" target="_blank" rel="noopener">MuseScore (Free Download filtered)</a><br />Some free tabs in
                MusicXML format
            </li>
            <li><a href="https://gprotab.net/" target="_blank" rel="noopener">GProTab</a><br />Free Guitar Pro tabs in *.gp format</li>
        </ul>
    </div>
</template>

<style lang="scss">
.img-details {
    opacity: 1 !important;
    visibility: visible !important;
}

.my-container label :is(input, select) {
    margin-top: 6px;
}

.blank-tabs {
    padding: 0;
    list-style: none;
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    a {
        color: var(--accent);
    }
}

.free-resources li {
    margin-bottom: 15px;
}
</style>
