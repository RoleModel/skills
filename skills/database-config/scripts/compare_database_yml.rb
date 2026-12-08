#!/usr/bin/env ruby
# frozen_string_literal: true

# Renders two database.yml files the way Rails reads them, ERB first and then YAML,
# once for each setup in SETUPS, and prints every difference.
#
# Run it from the app's root folder:
#
#   bundle exec ruby compare_database_yml.rb BEFORE AFTER SETUPS
#
# SETUPS is a YAML file. Each setup has the ENV for the old file and the ENV for
# the new file, because the migration renames the keys:
#
#   devcontainer:
#     before: { POSTGRES_HOST: postgres, POSTGRES_PASSWORD: password }
#     after: { DB_HOST: postgres, POSTGRES_USER: postgres, POSTGRES_PASSWORD: password }
#
# The script loads config/application.rb, so app code such as EnvValue or a custom
# pool method works in the ERB. Before each render it empties ENV and sets only the
# setup's keys, so your shell, .env files and env.rb do not change the result.
#
# Two differences do not change how Rails connects, so the script hides them:
#   - A key with no value. The PostgreSQL adapter drops it, as if it were not there.
#   - pool renamed to max_connections. Rails 8.1 reads pool as max_connections.
#
# Exit status: 0 when every setup renders the same, 1 when any differ.

require 'erb'
require 'yaml'
require 'tempfile'

before_file, after_file, setups_file = ARGV
unless [before_file, after_file, setups_file].all? { |file| file && File.file?(file) }
  abort 'usage: bundle exec ruby compare_database_yml.rb BEFORE AFTER SETUPS'
end

begin
  require File.expand_path('config/application', Dir.pwd)
rescue LoadError, StandardError => e
  warn "Could not load config/application.rb (#{e.class}: #{e.message})."
  warn 'Rendering without the app. ERB that calls app code will fail.'
end

def normalize(value)
  return value unless value.is_a?(Hash)

  hash = value.to_h { |key, item| [key.to_s, normalize(item)] }.compact
  hash['max_connections'] = hash.delete('pool') if hash.key?('pool') && !hash.key?('max_connections')
  hash.sort.to_h
end

def render(file, env)
  ENV.replace(env.to_h { |key, value| [key.to_s, value.to_s] })
  config = YAML.safe_load(ERB.new(File.read(file)).result, aliases: true, permitted_classes: [Symbol])
  YAML.dump(normalize(config || {}))
rescue StandardError => e
  "error: #{e.class}: #{e.message}\n"
end

def diff(before, after)
  Tempfile.create('before') do |old|
    Tempfile.create('after') do |new|
      old.write(before)
      new.write(after)
      old.flush
      new.flush
      `diff -u --label before --label after #{old.path} #{new.path}`
    end
  end
end

setups = YAML.safe_load_file(setups_file)
different = false

setups.each do |name, envs|
  output = diff(render(before_file, envs.fetch('before') || {}), render(after_file, envs.fetch('after') || {}))
  if output.empty?
    puts "== #{name}: same"
  else
    different = true
    puts "== #{name}: different", output
  end
end

exit(different ? 1 : 0)
