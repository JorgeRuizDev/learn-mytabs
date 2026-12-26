<script>
export default {
    props: {
        inline: {
            type: Boolean,
            default: false,
        },
    },
};
</script>

<template>
    <router-link class="navbar-brand" :class="{ inline }" to="/">
        <span class="waveform" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
        <span>MyTabs</span>
    </router-link>
</template>

<style scoped>
.navbar-brand {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    margin: 0;
    color: var(--ink);
    font-size: 1.35rem;
    font-weight: 750;
    letter-spacing: -.055em;
}

.waveform {
    display: flex;
    align-items: center;
    gap: 3px;
    height: 30px;
    transform: skew(-12deg);
}

.waveform i {
    width: 4px;
    height: 12px;
    background: var(--accent);
    border-radius: 2px;
}

.waveform i:nth-child(2) {
    height: 22px;
}
.waveform i:nth-child(3) {
    height: 30px;
}
.waveform i:nth-child(4) {
    height: 19px;
}
</style>
