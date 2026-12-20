<script setup lang="ts">
const petals = Array.from({ length: 40 }).map((_, i) => ({
  id: i,
  left: Math.random() * 100 + '%',
  animationDuration: 15 + Math.random() * 15 + 's', // Slow duration (15-30s)
  animationDelay: '-' + (Math.random() * 20) + 's', // Start at random times
  opacity: 0.3 + Math.random() * 0.5,
  size: 10 + Math.random() * 10 + 'px'
}))
</script>

<template>
  <div class="sakura-container">
    <div 
      v-for="petal in petals" 
      :key="petal.id" 
      class="petal" 
      :style="{ 
        left: petal.left, 
        animationDuration: petal.animationDuration, 
        animationDelay: petal.animationDelay,
        opacity: petal.opacity,
        width: petal.size,
        height: petal.size
      }"
    ></div>
  </div>
</template>

<style scoped>
.sakura-container {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  z-index: 0;
  overflow: hidden;
  background: var(--bg-primary); 
  transition: background 0.3s ease;
}

.petal {
  position: absolute;
  top: 0;
  background: linear-gradient(135deg, #ff7eb3, #ff758c);
  border-radius: 100% 0 100% 0;
  animation: fall linear infinite, sway ease-in-out infinite alternate;
  box-shadow: 0 0 5px rgba(255, 126, 179, 0.5);
  will-change: transform, translate;
}

/* Transform-only keyframes run on the compositor: no layout or repaint per frame behind blurred panels. */
@keyframes fall {
  0% {
    transform: translate3d(0, -10vh, 0) rotate(0deg);
  }
  100% {
    transform: translate3d(0, 110vh, 0) rotate(360deg);
  }
}

@keyframes sway {
  0% {
    translate: 0 0;
  }
  100% {
    translate: 50px 0;
  }
}
</style>
