require_relative 'boot'

require 'rails/all'

Bundler.require(*Rails.groups)

module WidgetShop
  # Connections for each process: DB_POOL, or else the thread count plus 2 for background threads.
  def self.database_pool_size
    ENV.fetch('DB_POOL') { ENV.fetch('RAILS_MAX_THREADS', 5).to_i + 2 }.to_i
  end

  class Application < Rails::Application
    config.load_defaults 8.1
  end
end
