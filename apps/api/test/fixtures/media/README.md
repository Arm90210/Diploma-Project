# Media test fixtures (step 2b.1)

Small files from real encoders, so the upload checks are tested against genuine output and not
only hand-built bytes. They contain a generated test tone and ffmpeg's test pattern, nothing else.
Made with ffmpeg 9.1 (libmp3lame, flac, libwebp):

```sh
ffmpeg -f lavfi -i "sine=frequency=440:sample_rate=8000:duration=6" -ac 1 -c:a flac -compression_level 8 tone.flac
ffmpeg -f lavfi -i "sine=frequency=440:sample_rate=16000:duration=6" -ac 1 -c:a libmp3lame -b:a 16k tone.mp3
ffmpeg -f lavfi -i "testsrc=size=240x240" -frames:v 1 cover.png
ffmpeg -f lavfi -i "testsrc=size=240x240" -frames:v 1 -q:v 8 cover.jpg
ffmpeg -f lavfi -i "testsrc=size=240x240" -frames:v 1 -c:v libwebp -quality 40 cover.webp
```

WAV files are built in the tests themselves.
