// Draws text onto a "paper" image with macOS's text engine (handles Hindi correctly).
// Usage: swift render.swift OUT.png WIDTH HEIGHT "FONT NAME" SIZE STYLE "line1\nline2..."
// STYLE: register (ruled paper), bill (white, printed), blank (no text, just a texture)
import AppKit
let a = CommandLine.arguments
let out = a[1], w = CGFloat(Double(a[2])!), h = CGFloat(Double(a[3])!)
let fontName = a[4], size = CGFloat(Double(a[5])!), style = a[6]
let text = a.count > 7 ? a[7].replacingOccurrences(of: "\\n", with: "\n") : ""
let img = NSImage(size: NSSize(width: w, height: h))
img.lockFocus()
let bg: NSColor = style == "bill" ? .white : NSColor(calibratedRed: 0.96, green: 0.93, blue: 0.84, alpha: 1)
bg.setFill(); NSRect(x: 0, y: 0, width: w, height: h).fill()
if style == "register" {
  NSColor(calibratedRed: 0.55, green: 0.65, blue: 0.85, alpha: 0.6).setStroke()
  var y = h - 90.0
  while y > 20 { let p = NSBezierPath(); p.move(to: NSPoint(x: 0, y: y)); p.line(to: NSPoint(x: w, y: y)); p.lineWidth = 1.5; p.stroke(); y -= size * 1.6 }
  NSColor(calibratedRed: 0.85, green: 0.3, blue: 0.3, alpha: 0.6).setStroke()
  let m = NSBezierPath(); m.move(to: NSPoint(x: 70, y: 0)); m.line(to: NSPoint(x: 70, y: h)); m.lineWidth = 2; m.stroke()
}
if style == "blank" {
  for i in 0..<40 { NSColor(calibratedWhite: 0.5 + Double(i % 7) * 0.05, alpha: 0.3).setFill()
    NSBezierPath(ovalIn: NSRect(x: Double((i * 97) % Int(w)), y: Double((i * 53) % Int(h)), width: 120, height: 80)).fill() }
}
if !text.isEmpty {
  let font = NSFont(name: fontName, size: size) ?? NSFont.systemFont(ofSize: size)
  let para = NSMutableParagraphStyle(); para.lineSpacing = size * 0.45
  let ink = style == "bill" ? NSColor.black : NSColor(calibratedRed: 0.1, green: 0.15, blue: 0.45, alpha: 0.95)
  let s = NSAttributedString(string: text, attributes: [.font: font, .foregroundColor: ink, .paragraphStyle: para])
  s.draw(in: NSRect(x: 90, y: 20, width: w - 120, height: h - 90))
}
img.unlockFocus()
let rep = NSBitmapImageRep(data: img.tiffRepresentation!)!
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
