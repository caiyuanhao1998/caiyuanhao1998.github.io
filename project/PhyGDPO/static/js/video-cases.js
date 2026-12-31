(() => {
  const section = document.querySelector('.case-section');
  if (!section) return;

  for (const gallery of section.querySelectorAll('.case-gallery')) {
    const toggle = gallery.querySelector('.case-toggle');
    toggle.hidden = false;
    const buttons = toggle.querySelectorAll('button');
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const showInputs = button.dataset.view === 'input';
        for (const option of buttons) {
          option.setAttribute('aria-pressed', String(option === button));
        }
        for (const figure of gallery.querySelectorAll('figure')) {
          figure.querySelector('video').hidden = showInputs;
          figure.querySelector('.case-input').hidden = !showInputs;
        }
      });
    }
  }

  const play = video => video.play().catch(() => {
    // Browsers may require a tap. Native controls stay available.
  });

  // Compare the same frames even when the three streams buffer at different rates.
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
      const videos = target.matches('video') ? [target] : target.querySelectorAll('video');
      for (const video of videos) {
        if (isIntersecting) play(video);
        else video.pause();
      }
    }
  });
  section.querySelectorAll('.case-row, .case-grid video').forEach(item => observer.observe(item));
})();
