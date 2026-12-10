# frozen_string_literal: true

# Loaded by scripts/record after the app's rails_helper; nothing is copied into the app.
require 'capybara/playwright'

# Panels and modals should slide in as a user sees them, even where the app's specs turn that off.
Capybara.disable_animation = false

RECORDING_SIZE = { width: 1280, height: 800 }.freeze

Capybara.register_driver :playwright_recording do |app|
  Capybara::Playwright::Driver.new(
    app,
    browser_type: :chromium,
    headless: true,
    args: ['--force-device-scale-factor=1', '--hide-scrollbars', '--no-sandbox'],
    # Let panels and modals animate in, as a user sees them.
    reducedMotion: 'no-preference',
    playwright_cli_executable_path: ENV.fetch('PLAYWRIGHT_CLI', 'npx playwright'),
    viewport: RECORDING_SIZE,
    record_video_size: RECORDING_SIZE
  )
end

module RecordingHelper
  CURSOR_JS = File.read(File.expand_path('recording_cursor.js', __dir__))
  GLIDE_STEPS = 18

  # Moves the real mouse to an element in small eased steps, so the drawn cursor glides there.
  module Glide
    class << self
      attr_accessor :active

      def to(playwright_page, element)
        element.scroll_into_view_if_needed
        target = center_of(element) or return
        from = @last || [RECORDING_SIZE[:width] / 2, RECORDING_SIZE[:height] / 2]
        GLIDE_STEPS.times do |step|
          playwright_page.mouse.move(*between(from, target, ease((step + 1) / GLIDE_STEPS.to_f)))
          sleep 0.018
        end
        @last = target
        sleep 0.25
      end

      def reset
        @last = nil
      end

      private

      def center_of(element)
        box = element.bounding_box or return
        [box['x'] + (box['width'] / 2), box['y'] + (box['height'] / 2)]
      end

      def between(from, to, progress)
        from.zip(to).map { |start, finish| start + ((finish - start) * progress) }
      end

      def ease(time)
        time < 0.5 ? 2 * time * time : 1 - ((((-2 * time) + 2)**2) / 2)
      end
    end
  end

  # Every click in a :recording spec glides the cursor to its target first.
  module GlidingClicks
    def click(*, **)
      Glide.to(@page, @element) if Glide.active
      super
    end
  end

  def pause(seconds = 1.2)
    sleep seconds
  end

  # Points at an element without clicking it.
  def glide_to(node)
    page.driver.with_playwright_page { |playwright_page| Glide.to(playwright_page, node.native) }
  end

  # Types visibly, a key at a time, where fill_in would paste the whole value at once.
  def type_into(label, text, delay: 40)
    find_field(label).click
    page.driver.with_playwright_page do |playwright_page|
      playwright_page.keyboard.press('ControlOrMeta+A')
      playwright_page.keyboard.type(text, delay:)
    end
    pause 0.3
  end

  def show_panel(selector = '[role=dialog]', seconds: 1.8)
    find(selector)
    pause seconds
  end

  def linger_on(text, seconds: 1.8)
    expect(page).to have_content(text)
    pause seconds
  end
end

Capybara::Playwright::Node.prepend(RecordingHelper::GlidingClicks)

RSpec.configure do |config|
  config.define_derived_metadata(:recording) do |metadata|
    metadata[:type] = :system
    # rspec-retry would record the failure and the rerun into one video; run once.
    metadata[:retry] = 1
  end

  config.include RecordingHelper, :recording

  config.before(:each, :recording) do
    driven_by :playwright_recording
    RecordingHelper::Glide.active = true
    RecordingHelper::Glide.reset
    # Only scripts/record sets RECORDING_PATH; without it the spec runs as a plain system spec.
    # The callback must be registered before the browser starts, or nothing is recorded.
    # The driver saves a clip on every session reset; a second one would overwrite the first, so it
    # is flagged for scripts/record to refuse.
    if (path = ENV.fetch('RECORDING_PATH', nil))
      page.driver.on_save_screenrecord do |video_path|
        File.empty?(path) ? FileUtils.cp(video_path, path) : FileUtils.touch("#{path}.extra")
      end
    end
    page.driver.with_playwright_page do |playwright_page|
      playwright_page.add_init_script(script: RecordingHelper::CURSOR_JS)
      # Start the mouse where the cursor is drawn and the first glide begins, not at the corner.
      playwright_page.mouse.move(RECORDING_SIZE[:width] / 2, RECORDING_SIZE[:height] / 2)
    end
  end

  config.after(:each, :recording) do
    RecordingHelper::Glide.active = false
  end
end
