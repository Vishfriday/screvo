package app.screvo.capture

import android.content.Context
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import java.io.File

/**
 * Joins a generated clip onto a recording as one file.
 *
 * The two never share a codec setup, picture size or frame rate, so unlike a
 * cut this cannot copy samples: both are re-encoded at the recording's size.
 * The output is shaped for CutExporter, which copies samples out of it later:
 * a keyframe every second, no B-frames, and upright pixels in place of a
 * rotation flag, because the cut does not carry that flag over.
 */
@OptIn(UnstableApi::class)
object ClipJoiner {

  data class Info(val durationSec: Double, val width: Int, val height: Int, val bitrate: Int)

  /** 0..100 while a join is running */
  @Volatile
  var progress = 0
    private set

  @Volatile
  private var busy = false

  fun info(path: String): Info {
    val r = MediaMetadataRetriever()
    try {
      r.setDataSource(path)
      fun num(key: Int) = r.extractMetadata(key)?.toLongOrNull() ?: 0L
      val w = num(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH).toInt()
      val h = num(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT).toInt()
      val turned = num(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION) % 180L != 0L
      return Info(
        durationSec = num(MediaMetadataRetriever.METADATA_KEY_DURATION) / 1000.0,
        width = if (turned) h else w,
        height = if (turned) w else h,
        bitrate = num(MediaMetadataRetriever.METADATA_KEY_BITRATE).toInt(),
      )
    } finally {
      r.release()
    }
  }

  fun join(
    context: Context,
    mainPath: String,
    clipPath: String,
    clipFirst: Boolean,
    mainEndSec: Double?,
    out: File,
    done: (Result<File>) -> Unit,
  ) {
    if (busy) return done(Result.failure(IllegalStateException("Another clip is still being added")))
    val main = info(mainPath)
    if (main.width <= 0 || main.height <= 0) {
      return done(Result.failure(IllegalStateException("The recording has no picture to join to")))
    }
    busy = true
    progress = 0

    // encoders want even sizes
    val width = main.width / 2 * 2
    val height = main.height / 2 * 2
    fun item(path: String, endSec: Double?): EditedMediaItem {
      val media = MediaItem.Builder().setUri(Uri.fromFile(File(path)))
      if (endSec != null) {
        media.setClippingConfiguration(
          MediaItem.ClippingConfiguration.Builder().setEndPositionMs((endSec * 1000).toLong()).build(),
        )
      }
      // fitted, never cropped: a cropped title would lose its first and last letters
      val fit = Presentation.createForWidthAndHeight(width, height, Presentation.LAYOUT_SCALE_TO_FIT)
      return EditedMediaItem.Builder(media.build()).setEffects(Effects(emptyList(), listOf(fit))).build()
    }
    val recording = item(mainPath, mainEndSec)
    val clip = item(clipPath, null)
    // asking for both tracks fills in silence where one of the two has no sound
    val sequence = EditedMediaItemSequence.withAudioAndVideoFrom(
      if (clipFirst) listOf(clip, recording) else listOf(recording, clip),
    )
    val composition = Composition.Builder(sequence)
      .setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL)
      .build()

    // Transformer has to be built, started and asked about on one looper thread
    val handler = Handler(Looper.getMainLooper())
    handler.post {
      fun finish(result: Result<File>) {
        busy = false
        if (result.isFailure) out.delete()
        done(result)
      }
      try {
        val encoder = DefaultEncoderFactory.Builder(context)
          .setRequestedVideoEncoderSettings(
            VideoEncoderSettings.Builder()
              // above the source's own rate, so small interface text survives a second encode
              .setBitrate((main.bitrate.toLong() * 3 / 2).coerceIn(8_000_000L, 24_000_000L).toInt())
              .setiFrameIntervalSeconds(1f)
              .setMaxBFrames(0)
              .build(),
          )
          .build()
        val transformer = Transformer.Builder(context)
          .setVideoMimeType(MimeTypes.VIDEO_H264)
          .setAudioMimeType(MimeTypes.AUDIO_AAC)
          .setPortraitEncodingEnabled(true)
          .setEncoderFactory(encoder)
          .addListener(object : Transformer.Listener {
            override fun onCompleted(composition: Composition, exportResult: ExportResult) =
              finish(Result.success(out))

            override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) =
              finish(Result.failure(exportException))
          })
          .build()
        transformer.start(composition, out.absolutePath)
        val holder = ProgressHolder()
        handler.post(object : Runnable {
          override fun run() {
            if (!busy) return
            if (transformer.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) progress = holder.progress
            handler.postDelayed(this, 300)
          }
        })
      } catch (e: Throwable) {
        finish(Result.failure(e))
      }
    }
  }
}
