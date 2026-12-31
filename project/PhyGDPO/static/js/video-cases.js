(() => {
  const section = document.querySelector('.case-section');
  if (!section) return;

  const play = video => video.play().catch(() => {
    // Browsers may require a tap. Native controls stay available.
  });

  // Compare the same frames even when the streams buffer at different rates.
  for (const row of section.querySelectorAll('.case-row')) {
    const videos = [...row.querySelectorAll('video')];
    const leader = videos[videos.length - 1];
    const tolerance = .05; // Less than a frame at both 15 and 16 fps.
    for (const video of videos) {
      video.addEventListener('play', () => {
        for (const other of videos) {
          if (other.paused) play(other);
        }
      });
      video.addEventListener('pause', () => {
        if (video.paused) videos.forEach(other => other.pause());
      });
      video.addEventListener('seeking', () => {
        for (const other of videos) {
          if (other.readyState && Math.abs(other.currentTime - video.currentTime) > tolerance) {
            other.currentTime = video.currentTime;
          }
        }
      });
    }
    const align = () => {
      if (leader.seeking || leader.paused || leader.readyState < 2) return;
      for (const other of videos) {
        if (other === leader || other.seeking || other.readyState < 2) continue;
        if (Math.abs(other.currentTime - leader.currentTime) > tolerance) {
          other.currentTime = leader.currentTime;
        }
      }
    };
    videos.forEach(video => video.addEventListener('playing', align));
    leader.addEventListener('timeupdate', align);
  }

  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // Only request videos in view. Observe each comparison as a unit.
  const observer = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      for (const video of target.querySelectorAll('video')) {
        if (isIntersecting) play(video);
        else video.pause();
      }
    }
  });
  section.querySelectorAll('.case-row').forEach(item => observer.observe(item));
})();
