# Digital Canvas

Draw on real paper with an ordinary pen and watch your strokes appear on an infinite canvas on your Windows PC. A webcam looks down at your desk, follows the pen tip, and uses the tip's shadow to tell when it touches the paper.

This is a Windows version of [VirtualCanvas](https://github.com/C0derTang/virtualcanvas), a Mac app by Christopher Tang.

## What you need

- Windows 10 or 11 (64-bit)
- A camera that can point **straight down** at your desk. A webcam on an arm or stand works, and so does a phone used as a webcam (on Windows 11: Settings > Bluetooth & devices > Mobile devices). A laptop's built-in camera faces you, so it won't work by itself.
- Plain light paper, and a lamp you can place to the side

Without a camera you can still draw with your phone, a mouse, a touch screen or a pen tablet.

## Install

1. Open this repository's **Actions** tab on GitHub and choose the latest green **Windows app** run.
2. Download **DigitalCanvas-Windows** under *Artifacts* and unzip it.
3. Run **DigitalCanvas-Setup** to install, or **DigitalCanvas-Portable** to use it without installing.

The app isn't code-signed, so Windows SmartScreen may warn you. Choose **More info > Run anyway** if you trust this build.

### Or run it from source

Install [Node.js 22](https://nodejs.org), then:

```sh
npm install
npm start
```

`npm run dist` builds the installer into `dist/`.

## Draw your first stroke

1. Aim the lamp from the side so the pen tip casts a clear shadow.
2. Click **Start drawing**. If the pen doesn't point to the top of the preview, click **Rotate 90°**.
3. Drag the corners of the outline to fit your paper.
4. Write inside the outline. Lift the tip clear of its shadow between strokes.

**Watch the shadow meter** under the preview. It should pass the mark when the pen touches and drop to almost nothing when you lift.

| Problem | Try |
| --- | --- |
| Strokes break or go missing | Move the lamp lower and to the side, use a darker pen, or raise **Contact sensitivity** |
| Ink appears while the pen is in the air | Lift higher, or lower **Contact sensitivity** |
| "No pen found" | Keep the tip and some of the barrel visible. Black, red, blue and green pens and yellow pencils work best |
| Slow or jerky | Add light. Webcams drop their frame rate in dim rooms |

## Draw with your phone

1. Connect the phone and the laptop to the same Wi-Fi.
2. Click the **phone** button at the top of the app. If Windows asks about the firewall, allow **private networks**.
3. Scan the QR code with the phone's camera and open the link. There is nothing to install.

Draw with one finger; the strokes appear on the laptop as you draw. Use two fingers to move and zoom. The phone shows the same canvas, so turning it sideways gives you more room.

If the phone can't connect, check that it isn't using mobile data or a guest network (guest and public Wi-Fi often block devices from reaching each other), and that Windows treats your Wi-Fi as a private network.

### On the website

`npm run site` builds a browser version into `dist-site/` for any static host. Phone drawing works there too: click the phone button and scan the code. Because a website can't listen on your Wi-Fi, the free public [PeerJS](https://peerjs.com) service introduces the two devices, and both need internet access.

The phone can also be the camera over your paper, so the laptop doesn't need one:

1. On the laptop, click **Use my phone as the camera** and scan the code.
2. On the phone, tap **Film my paper** and allow the camera.
3. Fix the phone above the paper, pointing straight down, with a lamp to the side.
4. Draw with a real pen. The ink appears on the laptop. If it comes out upside down, click **Turn around**.

The video travels over the same encrypted WebRTC connection and is never recorded.

## Controls

| Action | How |
| --- | --- |
| Choose a tool or color | Tap the purple strip on your desk with the pen, or click the toolbar |
| Pan | Slide your index finger on the desk with the thumb tucked in; or scroll, or drag with the right mouse button |
| Zoom | Keep the index finger down and spread or pinch your thumb; or Ctrl + scroll |
| Pen, Brush, Fill, Eraser | P, B, F, E |
| Undo / redo | Ctrl Z / Ctrl Y |
| Fit all ink / back to 100% | Ctrl 1 / Ctrl 0 |
| Export / open a PNG | Ctrl S / Ctrl O |

**Export before closing.** Drawings aren't saved automatically.

## Privacy

Everything runs on your computer. Video is never recorded or uploaded, and the microphone is never used.

Phone drawing is off until you click the phone button. Strokes and the canvas picture then travel directly between the two devices over your Wi-Fi, not through the internet. The connection is not encrypted, so use a network you trust. Each QR code contains a new secret, and only one phone can be connected at a time.

On the website, PeerJS is contacted only after you click the phone button. It sees both devices' network addresses and the connection code. Strokes and pictures travel over encrypted WebRTC, directly between the devices when possible and otherwise through a relay that can't read them.

## Differences from the Mac app

- Works with any webcam, with rotate, mirror and adjustable corners, because Windows has no Desk View
- Contact sensitivity and a shadow meter replace the two-photo manual calibration
- Hand gestures use MediaPipe and need a free hand; panning with the pencil still in your grip is not supported
- No clip recorder
- You can also draw from a phone

## Development

`npm test` runs the tracking, smoothing, gesture and fill tests. `node scripts/smoke.mjs <exe>` starts a built app with a fake camera.

| Folder | Contents |
| --- | --- |
| `app/core` | Tracking, smoothing, gestures and geometry, with no browser code |
| `app/workers` | Camera frames in, pen and hand positions out |
| `app/ui` | Canvas, toolbar and settings |
| `app/phone` | The page a phone opens |
| `electron` | The Windows shell and the phone connection |

## License

[MIT](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md).
