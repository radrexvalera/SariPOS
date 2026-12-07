// Face detection + recognition in the browser (models are served from /models).
// The face-api bundle is large, so it is only loaded on pages that need the camera.
let facePromise = null;

export function loadFace() {
  if (!facePromise) {
    facePromise = (async () => {
      const faceapi = await import('@vladmandic/face-api');
      await faceapi.tf.ready();
      await Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri('/models'),
        faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
        faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
      ]);
      return faceapi;
    })().catch((e) => {
      facePromise = null;
      throw e;
    });
  }
  return facePromise;
}

/**
 * Detect the most prominent face in a video element.
 * Returns { descriptor: number[128], box, score } or null.
 */
export async function detectFace(video) {
  const faceapi = await loadFace();
  if (!video || video.readyState < 2) return null;
  const r = await faceapi
    .detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.5 }))
    .withFaceLandmarks()
    .withFaceDescriptor();
  if (!r) return null;
  const { box } = r.detection;
  return {
    descriptor: Array.from(r.descriptor),
    score: r.detection.score,
    // Relative box size helps us ask people to come closer.
    size: box.width / video.videoWidth,
  };
}
