<script setup lang="ts">
// Preferences of this browser. They are saved as they change.
import { ref, watch } from "vue";
import StorageSettings from "../features/library/components/StorageSettings.vue";
import { ScrollMode, type Setting, SettingSchema } from "./settings.ts";
import { applyTheme, generalError, getSetting, successMessage } from "./app.ts";

const setting = ref<Setting>(getSetting());
const scales = [0.8, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 2, 3];
const isHorizontal = () => setting.value.scoreStyle === "horizontal-tab";

watch(setting, (changed) => {
    localStorage.setItem("userSetting", JSON.stringify(SettingSchema.parse(changed)));
    applyTheme(false);
}, { deep: true });

function resetToDefault() {
    if (!window.confirm("Are you sure you want to reset your local settings?")) return;
    try {
        setting.value = SettingSchema.parse({});
        successMessage("Reset to default settings successfully");
    } catch (error) {
        generalError(error);
    }
}
</script>

<template>
    <div class="container my-container preferences">
        <h1 class="mb-3">Settings</h1>

        <h2 class="mt-4 mb-4">Tab Player</h2>
        <div class="mb-3">
            <label for="scoreStyle" class="form-label">Style</label>
            <select id="scoreStyle" class="form-select" v-model="setting.scoreStyle">
                <option value="tab">Tab</option>
                <option value="score">Score</option>
                <option value="score-tab">Tab + Score</option>
                <option value="horizontal-tab">Horizontal Tab</option>
            </select>
        </div>
        <div class="mb-3">
            <label for="scoreColor" class="form-label">Paper of the Tabs and Pages</label>
            <select id="scoreColor" class="form-select" v-model="setting.scoreColor">
                <option value="light">Light</option>
                <option value="dark">Dark</option>
            </select>
        </div>
        <div class="mb-3">
            <label for="preferredInstrument" class="form-label">Preferred Instrument</label>
            <select id="preferredInstrument" class="form-select" v-model="setting.preferredInstrument">
                <option value="none">None</option>
                <option value="bass">Bass</option>
                <option value="guitar">Guitar</option>
            </select>
        </div>
        <div class="mb-3">
            <label for="scale" class="form-label">Tab/Score Display Scale</label>
            <select id="scale" class="form-select" v-model.number="setting.scale">
                <option v-for="scale in scales" :key="scale" :value="scale">{{ Math.round(scale * 100) }}%</option>
            </select>
        </div>
        <div class="mb-3">
            <label for="barsPerRow" class="form-label">Bars per Line</label>
            <select id="barsPerRow" class="form-select" v-model.number="setting.barsPerRow" :disabled="isHorizontal()">
                <option :value="0">As many as fit</option>
                <option v-for="n in 8" :key="n" :value="n">{{ n }}</option>
            </select>
        </div>
        <div class="mb-3">
            <label for="scrollMode" class="form-label">
                Scroll<span v-if="isHorizontal()"> (always smooth with the horizontal tab)</span>
            </label>
            <select id="scrollMode" class="form-select" v-model="setting.scrollMode" :disabled="isHorizontal()">
                <option :value="ScrollMode.Continuous">Scroll</option>
                <option :value="ScrollMode.Off">Off</option>
                <option :value="ScrollMode.Smooth">Smooth Scroll</option>
            </select>
        </div>
        <div class="mb-3">
            <label for="showKeySignature" class="form-label">Show Key Signature</label>
            <select id="showKeySignature" class="form-select" v-model="setting.showKeySignature">
                <option :value="true">Yes</option>
                <option :value="false">No</option>
            </select>
        </div>
        <div class="mb-3">
            <label for="showSyncOffset" class="form-label">Show Sync Offset in Tab View</label>
            <select id="showSyncOffset" class="form-select" v-model="setting.showSyncOffset">
                <option :value="true">Yes</option>
                <option :value="false">No</option>
            </select>
        </div>
        <div class="mb-3">
            <label for="toolbarAutoHide" class="form-label">Compact toolbar</label>
            <select id="toolbarAutoHide" class="form-select" v-model="setting.toolbarAutoHide">
                <option :value="false">No</option>
                <option :value="true">Yes</option>
            </select>
        </div>

        <h2 class="mt-5 mb-4">Assists</h2>
        <div class="mb-3">
            <label for="noteColor" class="form-label">Tab Number Color</label>
            <select id="noteColor" class="form-select" v-model="setting.noteColor">
                <option value="none">No Color</option>
                <option value="rocksmith">Rocksmith 2014 Color Scheme</option>
                <option value="five-string">5-string Bass Color Scheme</option>
            </select>
        </div>

        <h2 class="mt-5 mb-4">Tab List</h2>
        <div class="mb-3">
            <label for="groupByArtist" class="form-label">Group tabs by folder</label>
            <select id="groupByArtist" class="form-select" v-model="setting.groupByArtist">
                <option :value="false">No</option>
                <option :value="true">Yes</option>
            </select>
        </div>

        <StorageSettings />

        <h2 class="mt-5 mb-4">Others</h2>
        <div class="mb-3">
            <div class="d-flex gap-2">
                <button class="btn btn-danger" @click="resetToDefault">Reset Local</button>
            </div>
        </div>
    </div>
</template>

<style scoped lang="scss">
.preferences {
    h2 {
        margin-bottom: 12px !important;
        color: var(--accent);
    }

    h2 ~ div {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        align-items: center;
        gap: 16px;
        padding: 12px 0;
        border-bottom: 1px solid var(--edge);
        margin-bottom: 0 !important;

        label {
            margin: 0;
            color: var(--ink);
        }

        .d-flex {
            grid-column: 1 / -1;
        }
    }

    @media (max-width: 580px) {
        h2 ~ div {
            grid-template-columns: 1fr;
            gap: 8px;
        }
    }
}
</style>
